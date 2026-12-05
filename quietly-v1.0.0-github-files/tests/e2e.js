// Browser tests for Quietly. Needs Playwright (npm install playwright && npx playwright install chromium).
//   node tools/build.js && node tests/e2e.js
// Set SHOTS=some/folder to also save screenshots. Runs the same checks against:
//   multi   the multi-file source folder, served by a plain file server
//   single  dist/index.html as the ONLY file the host serves (everything else is 404)
//   worker  dist/worker.js, run through a small adapter that behaves like a Cloudflare Worker
const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { pathToFileURL } = require('url');

const SITE = path.resolve(__dirname, '..');
const SCRATCH = fs.mkdtempSync(path.join(os.tmpdir(), 'quietly-test-'));   // backup files made during the run go here
const SHOTS = process.env.SHOTS || '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });
const shot = (page, name, opts = {}) => (SHOTS ? page.screenshot({ path: path.join(SHOTS, name + '.png'), ...opts }) : null);
process.env.SITE_ROOT = SITE;
const startMulti = require('./static-server.js');

const results = [];
const check = (name, ok, extra = '') => { results.push(!!ok); console.log((ok ? 'PASS ' : 'FAIL ') + name + (ok ? '' : '  ' + extra)); };

const stray = (pg) => pg.evaluate(() => {
  const out = [], w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) { if (['SCRIPT', 'STYLE'].includes(w.currentNode.parentElement.tagName)) continue; const t = w.currentNode.nodeValue.trim(); if (/^(null|undefined|NaN)$/.test(t) || /\[object |undefined|NaN/.test(t)) out.push(t.slice(0, 40)); }
  return out;
});

// ------------------------------------------------------------------ servers
function listen(server, port) { return new Promise((r) => server.listen(port, () => r(server))); }

async function startSingle(port) {
  const html = fs.readFileSync(path.join(SITE, 'dist/index.html'));
  const server = http.createServer((req, res) => {
    if (req.url === '/' || req.url === '/index.html') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); return res.end(html); }
    res.writeHead(404, { 'Content-Type': 'text/plain' }); res.end('not found');
  });
  await listen(server, port);
  return { server, url: 'http://localhost:' + port + '/' };
}

async function startWorker(port) {
  const copy = path.join(SCRATCH, 'worker-under-test.mjs');
  fs.copyFileSync(path.join(SITE, 'dist/worker.js'), copy);
  const mod = await import(pathToFileURL(copy).href + '?t=' + Date.now());
  const server = http.createServer(async (req, res) => {
    const resp = await mod.default.fetch(new Request('http://localhost:' + port + req.url, { method: req.method }));
    const headers = {};
    resp.headers.forEach((v, k) => { headers[k] = v; });
    res.writeHead(resp.status, headers);
    res.end(Buffer.from(await resp.arrayBuffer()));
  });
  await listen(server, port);
  return { server, url: 'http://localhost:' + port + '/' };
}

// ------------------------------------------------------------------ steps used by several suites
async function runIntake(page) {
  await page.waitForSelector('.intake');
  await page.click('text=A friend');
  await page.waitForSelector('text=What is still tied together?');
  await page.click('button:has-text("Continue")');
  await page.click('text=Still deciding');
  await page.waitForSelector('text=Do you ever feel unsafe');
  await page.click('label.choice:has(strong:text-is("No"))');
  await page.click('button:has-text("Show my guide")');
  await page.waitForSelector('.phase');
}

async function newContext(browser, extra = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true, ...extra });
  await ctx.route('https://www.google.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<h1>ordinary site</h1>' }));
  return ctx;
}

function watch(page, bag) {
  page.on('console', (m) => { if (m.type() === 'error') bag.errors.push(m.text()); });
  page.on('pageerror', (e) => bag.errors.push('pageerror: ' + e.message));
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (!u.protocol.startsWith('http')) return;
    if (r.isNavigationRequest()) return;
    bag.requests.push(r.url());
  });
}

// the two side cards: where they are on screen and whether they are really showing
const railInfo = (pg) => pg.evaluate(() => {
  const main = document.getElementById('view').getBoundingClientRect();
  const nav = document.getElementById('nav');
  const navBottom = nav.hidden ? document.querySelector('.top').getBoundingClientRect().bottom : nav.getBoundingClientRect().bottom;
  const cards = [...document.querySelectorAll('.rail')].map((e) => {
    const r = e.getBoundingClientRect();
    return { side: e.classList.contains('rail-left') ? 'left' : 'right', shown: getComputedStyle(e).display !== 'none' && r.width > 0, l: r.left, r: r.right, t: r.top, b: r.bottom };
  });
  return { cards, shown: cards.filter((c) => c.shown), mainL: main.left, mainR: main.right, navBottom, vw: innerWidth, vh: innerHeight, sideways: document.documentElement.scrollWidth > innerWidth };
});
// Every button (and the Pause / Decode cards) except the red ones (Quick exit, erase) must share one look: dark fill, quiet outline, nothing bright.
// --surface is rgb(19, 21, 26) and --line-2 is rgb(50, 55, 68).
const buttonLook = async (pg) => {
  await pg.mouse.move(0, 0);        // so nothing is in its hover state
  return pg.evaluate(() => {
    const bad = []; let count = 0;
    for (const el of document.querySelectorAll('.btn:not(.danger):not(.exit), .quick-btn')) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height || el.closest('[hidden]')) continue;
      count += 1;
      const cs = getComputedStyle(el);
      if (cs.backgroundColor !== 'rgb(19, 21, 26)' || cs.borderTopColor !== 'rgb(50, 55, 68)' || cs.borderTopWidth !== '1px' || cs.borderTopStyle !== 'solid') bad.push((el.textContent || '').trim().slice(0, 24) + ' bg ' + cs.backgroundColor + ' border ' + cs.borderTopColor);
    }
    return { count, bad: bad.slice(0, 5) };
  });
};

const contrast = (pg, sel) => pg.evaluate((q) => {
  const lum = (c) => { const [r, g, b] = c.match(/[\d.]+/g).slice(0, 3).map(Number).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
  const el = document.querySelector(q);
  let bg = el, color = getComputedStyle(el).color;
  while (bg && /rgba\(0, 0, 0, 0\)|transparent/.test(getComputedStyle(bg).backgroundColor)) bg = bg.parentElement;
  const b = bg ? getComputedStyle(bg).backgroundColor : 'rgb(11, 12, 15)';
  const [hi, lo] = [lum(color), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}, sel);

const NOTE = 'secret-note-xyz-123';
const PASS = 'correct horse battery staple';

// ------------------------------------------------------------------ the checks
async function suite(browser, name, start, { full }) {
  const L = (s) => `[${name}] ${s}`;
  const { server, url } = await start;
  const bag = { errors: [], requests: [] };

  // ---------- first page
  let ctx = await newContext(browser);
  let page = await ctx.newPage(); watch(page, bag);
  const resp = await page.goto(url);
  await page.waitForSelector('#start-guest');
  check(L('page is styled'), (await page.evaluate(() => getComputedStyle(document.body).backgroundColor)) === 'rgb(11, 12, 15)');
  check(L('the "loading / script didn\'t start" note is gone once the guide runs'), (await page.$$('.boot-note')).length === 0);
  const gate = await page.textContent('#view');
  check(L('no sign-in form, no tabs, no account wording'), (await page.$$('#u, #p, .tab')).length === 0 && !/Create (private )?account|Sign in\b|Username/.test(gate));
  check(L('no AI helper anywhere'), (await page.$$('#ai-fab, .ai-panel')).length === 0 && !/Gemini|AI helper|\bAI\b/.test(await page.evaluate(() => document.body.innerText)));
  const gateBtns = await buttonLook(page);
  check(L('first page: every button has the same dark look (nothing bright)'), gateBtns.count >= 2 && gateBtns.bad.length === 0, JSON.stringify(gateBtns));
  check(L('offers start-without-saving and save-on-device'), await page.isVisible('#start-guest') && await page.isVisible('#save-open') && await page.isVisible('#open-backup'));
  check(L('says the host can see a visit'), (await page.textContent('.fineprint')).includes('the company that hosts it can see that a visit happened'));
  check(L('promises are honest (nothing leaves the device, saving is a choice)'), (await page.textContent('.promises')).includes('Nothing leaves your device.') && (await page.textContent('.promises')).includes('Saving is your choice.'));
  check(L('no stray null/undefined text on the first page'), (await stray(page)).length === 0);

  // skip link
  await page.keyboard.press('Tab');
  check(L('Skip to content is the first Tab stop'), await page.evaluate(() => document.activeElement && document.activeElement.classList.contains('skip')));
  check(L('Skip to content is invisible until focused, then visible'), await page.evaluate(() => { const r = document.activeElement.getBoundingClientRect(); return r.left >= 0 && r.width > 40; }));
  await page.keyboard.press('Enter');
  check(L('Skip to content moves focus into the main area'), await page.evaluate(() => document.activeElement && document.activeElement.closest('main') !== null));
  check(L('Skip to content leaves the address clean (no #view)'), !page.url().includes('#'));

  if (name !== 'multi') {
    check(L('the whole site came from ONE request (nothing else was needed)'), bag.requests.length === 0, JSON.stringify(bag.requests));
  }
  if (name === 'worker') {
    const h = resp.headers();
    check(L('worker sends the security headers'),
      /sha256-/.test(h['content-security-policy'] || '') && /frame-ancestors 'none'/.test(h['content-security-policy']) && h['x-frame-options'] === 'DENY' && h['referrer-policy'] === 'no-referrer'
      && h['x-content-type-options'] === 'nosniff' && h['cross-origin-opener-policy'] === 'same-origin' && h['cache-control'] === 'no-store');
    const other = await page.request.get(url + 'css/app.css');
    const post = await page.request.post(url, { data: 'x' });
    check(L('worker answers other paths with 404 and other methods with 405'), other.status() === 404 && post.status() === 405);
  }

  // CSP really blocks injected script, in a throw-away page
  {
    const p2 = await ctx.newPage();
    const bag2 = { errors: [], requests: [] }; watch(p2, bag2);
    await p2.goto(url); await p2.waitForSelector('#start-guest');
    const blocked = await p2.evaluate(() => new Promise((res) => {
      document.addEventListener('securitypolicyviolation', () => res(true), { once: true });
      const s = document.createElement('script'); s.textContent = 'window.__ran = 1'; document.head.appendChild(s);
      setTimeout(() => res(false), 700);
    }));
    check(L('an injected inline script is blocked by the page policy'), blocked && !(await p2.evaluate(() => window.__ran)));
    await p2.close();
  }

  // ---------- guest session
  await page.click('#start-guest');
  await runIntake(page);
  const steps = (await page.$$('.step')).length;
  check(L('guide builds (' + steps + ' steps)'), steps >= 15);
  await page.click('.nav-btn:has-text("Journal")');
  check(L('guest journal says it is not saved'), /not saving|disappear/.test(await page.textContent('.page-head')));
  await page.fill('textarea[aria-label="New note"]', 'a private note');
  await page.click('button:has-text("Save note")');
  await page.waitForSelector('.note-card');
  check(L('guest journal works'), (await page.textContent('.note-card')).includes('a private note'));
  await page.click('.nav-btn:has-text("Pause")');
  check(L('Pause page works (timer)'), await page.isVisible('.clock'));
  await page.click('.nav-btn:has-text("Safety")');
  check(L('safety page works'), (await page.$$('#plan li')).length === 10);
  await page.click('.nav-btn:has-text("Settings")');
  const st = await page.textContent('#view');
  check(L('guest settings: saving explained, offer to save, no AI/account'), st.includes('without saving') && await page.isVisible('#save-here') && !/Gemini|AI helper|Create an account/.test(st));
  check(L('no stray null/undefined text (guest settings)'), (await stray(page)).length === 0);
  const stored = await page.evaluate(() => ({ ls: localStorage.length, ss: sessionStorage.length, cookie: document.cookie }));
  check(L('guest mode writes NOTHING to localStorage, sessionStorage or cookies'), stored.ls === 0 && stored.ss === 0 && stored.cookie === '', JSON.stringify(stored));
  if (name === 'single') await shot(page, '19-v11-settings-guest', { fullPage: true });

  // quick exit from a guest session
  await Promise.all([page.waitForURL('https://www.google.com/**'), page.click('#quick-exit')]);
  check(L('quick exit leaves the site'), page.url().startsWith('https://www.google.com/'));
  await page.goto(url); await page.waitForSelector('#start-guest'); await page.click('#start-guest'); await page.waitForSelector('.intake');
  check(L('nothing was kept from the guest session'), (await page.textContent('h1')).includes('Who are you going no contact with'));
  await Promise.all([page.waitForURL('https://www.google.com/**'), (async () => { for (let i = 0; i < 3; i++) await page.keyboard.press('Escape'); })()]);
  check(L('Esc three times leaves the site'), page.url().startsWith('https://www.google.com/'));
  await ctx.close();

  // links and sponsor details are checked before they are shown (multi-file copy only, where the one config file can be swapped)
  if (name === 'multi') {
    const source = fs.readFileSync(path.join(SITE, 'js/support.js'), 'utf8');
    const variants = {
      sponsor: source.replace('sponsor: null', "sponsor: { name: 'Calm Counselling', line: 'A free first session.', url: 'https://example.org/start' }"),
      badSponsor: source.replace('sponsor: null', "sponsor: { name: 'Bad', line: 'x', url: 'javascript:alert(1)' }"),
      httpSponsor: source.replace('sponsor: null', "sponsor: { name: 'Plain', line: 'x', url: 'http://example.org' }"),
      badKofi: source.replace("kofiUrl: 'https://ko-fi.com/tuxvo'", "kofiUrl: 'http://ko-fi.com/tuxvo'"),
      badMail: source.replace("email: 'quietly.info@gmail.com'", "email: 'a@b.com\\nBcc: x@y.com'"),
    };
    const results2 = {};
    for (const [key, body] of Object.entries(variants)) {
      const vctx = await newContext(browser);
      await vctx.route('**/js/support.js', (r) => r.fulfill({ status: 200, contentType: 'text/javascript', body }));
      const vp = await vctx.newPage(); watch(vp, bag);
      await vp.goto(url); await vp.waitForSelector('#start-guest'); await vp.click('#start-guest'); await runIntake(vp);
      results2[key] = await vp.evaluate(() => ({
        left: document.querySelector('.rail-left') ? document.querySelector('.rail-left').textContent : '',
        right: document.querySelector('.rail-right') ? document.querySelector('.rail-right').textContent : '',
        links: [...document.querySelectorAll('.rail a')].map((a) => ({ href: a.getAttribute('href'), rel: a.rel })),
      }));
      await vctx.close();
    }
    const r = results2;
    check(L('sponsor: a filled-in sponsor is shown with the label "Sponsor", their name and a rel="sponsored" https link'),
      r.sponsor.right.includes('Sponsor') && r.sponsor.right.includes('Calm Counselling') && !r.sponsor.right.includes('This space is open')
      && r.sponsor.links.some((l) => l.href === 'https://example.org/start' && /sponsored/.test(l.rel) && /noopener/.test(l.rel)), JSON.stringify(r.sponsor));
    check(L('sponsor: a javascript: or http: sponsor address is never linked (the open spot shows instead)'),
      [r.badSponsor, r.httpSponsor].every((v) => v.right.includes('This space is open') && v.links.every((l) => /^(https:\/\/ko-fi|mailto:)/.test(l.href))), JSON.stringify([r.badSponsor, r.httpSponsor]));
    check(L('sponsor: an http Ko-fi address is not linked and that card is left out'), r.badKofi.left === '' && r.badKofi.links.every((l) => l.href.startsWith('mailto:')), JSON.stringify(r.badKofi));
    check(L('sponsor: an email address with a hidden second line (header injection) is refused and nothing is linked'), !r.badMail.links.some((l) => l.href.startsWith('mailto:')) && r.badMail.right === '', JSON.stringify(r.badMail));
  }

  if (!full) {
    check(L('no console or page errors'), bag.errors.filter((e) => !/Executing inline script violates|violates the following Content Security Policy/.test(e)).length === 0, JSON.stringify(bag.errors));
    server.close();
    return;
  }

  // ================================================================== saving on this device
  ctx = await newContext(browser);
  page = await ctx.newPage(); watch(page, bag);
  await page.goto(url); await page.waitForSelector('#save-open');
  await page.click('#save-open');
  await page.waitForSelector('#new-1');
  check(L('create form shows two passphrase boxes and the no-reset tick'), await page.isVisible('#new-2') && await page.isVisible('#new-agree'));

  await page.fill('#new-1', 'short'); await page.fill('#new-2', 'short'); await page.check('#new-agree'); await page.click('#create-btn');
  check(L('a short passphrase is refused'), (await page.textContent('.form-msg')).includes('at least 10'));
  await page.fill('#new-1', PASS); await page.fill('#new-2', PASS + 'x'); await page.click('#create-btn');
  check(L('mismatched passphrases are refused'), (await page.textContent('.form-msg')).includes('don’t match'));
  await page.fill('#new-2', PASS); await page.uncheck('#new-agree'); await page.click('#create-btn');
  check(L('must tick the no-reset box'), /tick the box/i.test(await page.textContent('.form-msg')));
  await page.check('#new-agree'); await page.click('#create-btn');
  await page.waitForSelector('.intake');
  check(L('a good passphrase creates the saved copy and starts the guide'), true);
  await shot(page, '20-v11-create');

  await runIntake(page);
  const cb = page.locator('.step input[type=checkbox]').first();
  const stepLabel = await cb.getAttribute('aria-label');
  await cb.check();
  await page.click('.nav-btn:has-text("Journal")');
  check(L('saved-mode journal says notes are saved and locked'), (await page.textContent('.page-head')).includes('locked with your passphrase'));
  await page.fill('textarea[aria-label="New note"]', NOTE);
  await page.click('button:has-text("Save note")');
  await page.waitForSelector('.note-card');
  await page.waitForFunction(() => document.getElementById('save-status').textContent.includes('Saved on this device'));
  check(L('the header says "Saved on this device"'), true);

  const raw = await page.evaluate(() => ({ keys: Object.keys(localStorage), blob: localStorage.getItem('quietly.vault.v1'), ss: sessionStorage.length, cookie: document.cookie }));
  const blob = JSON.parse(raw.blob);
  check(L('exactly one thing is stored, under one key'), raw.keys.length === 1 && raw.keys[0] === 'quietly.vault.v1' && raw.ss === 0 && raw.cookie === '', JSON.stringify(raw.keys));
  check(L('stored blob is locked (AES-GCM, PBKDF2 600,000 rounds, random salt/iv)'), blob.app === 'quietly' && blob.v === 1 && blob.iter === 600000 && blob.kdf === 'PBKDF2-SHA256' && blob.salt.length >= 20 && blob.iv.length === 16 && blob.data.length > 100);
  check(L('stored blob contains no readable answers or notes'), !/secret-note|friend|Still deciding|deciding|startDate|journal|prefs/i.test(raw.blob), raw.blob.slice(0, 80));
  const before = blob.data;
  await page.click('.nav-btn:has-text("Pause")');
  await page.click('.nav-btn:has-text("Journal")');
  await page.fill('textarea[aria-label="New note"]', 'second note');
  await page.click('button:has-text("Save note")');
  await page.waitForFunction((b) => JSON.parse(localStorage.getItem('quietly.vault.v1')).data !== b, before);
  check(L('every save uses a fresh random iv (ciphertext changes)'), true);

  // settings in saved mode
  await page.click('.nav-btn:has-text("Settings")');
  const sv = await page.textContent('#saving');
  check(L('saved-mode settings: explains saving, offers backup, lock and erase'), sv.includes('saved on this device') && await page.isVisible('#backup-download') && await page.isVisible('#lock-now') && await page.isVisible('#erase-saved'));
  check(L('no stray null/undefined text (saved settings)'), (await stray(page)).length === 0);
  if (name === 'single') await shot(page, '21-v11-settings-saved', { fullPage: true });

  // backup download
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#backup-download')]);
  const backupPath = path.join(SCRATCH, 'backup-' + name + '.json');
  await dl.saveAs(backupPath);
  const backupText = fs.readFileSync(backupPath, 'utf8');
  const backup = JSON.parse(backupText);
  check(L('backup file downloads with a dated name'), /^quietly-backup-\d{4}-\d{2}-\d{2}\.json$/.test(dl.suggestedFilename()), dl.suggestedFilename());
  check(L('backup is locked the same way and has no readable content'), backup.app === 'quietly' && backup.iter === 600000 && !/secret-note|friend|deciding/i.test(backupText));

  // lock, then unlock
  await page.click('#lock-now');
  await page.waitForSelector('#unlock-pass');
  check(L('Lock now returns to "Welcome back" with an unlock form'), (await page.textContent('h2')).includes('Welcome back') && (await page.textContent('.notice')).includes('Locked'));
  check(L('after locking nothing readable is left on the page'), !(await page.textContent('body')).includes(NOTE));
  await shot(page, '22-v11-welcome-back');
  await page.fill('#unlock-pass', 'not the passphrase'); await page.click('#unlock-btn');
  await page.waitForFunction(() => document.querySelector('.form-msg') && document.querySelector('.form-msg').textContent.length > 0);
  check(L('wrong passphrase: plain message, stays locked'), (await page.textContent('.form-msg')).includes('doesn’t match') && await page.isVisible('#unlock-pass'));
  await page.fill('#unlock-pass', PASS); await page.click('#unlock-btn');
  await page.waitForSelector('.phase');
  check(L('right passphrase: back in the guide'), true);
  check(L('the ticked step is still ticked'), await page.getByLabel(stepLabel, { exact: true }).isChecked());
  await page.click('.nav-btn:has-text("Journal")');
  const notes = await page.textContent('#view');
  check(L('both notes are still there'), notes.includes(NOTE) && notes.includes('second note'));
  await page.click('.nav-btn:has-text("Settings")');
  check(L('guide is still set up for "A friend"'), (await page.textContent('#view')).includes('A friend'));

  // reload with the key forgotten, then unlock again
  await page.reload(); await page.waitForSelector('#unlock-pass');
  check(L('after a reload the page is locked again (the key lives only in memory)'), true);
  await page.fill('#unlock-pass', PASS); await page.click('#unlock-btn'); await page.waitForSelector('.phase');

  // quick exit while unlocked: memory wiped, saved copy intact
  await Promise.all([page.waitForURL('https://www.google.com/**'), page.click('#quick-exit')]);
  await page.goto(url); await page.waitForSelector('#unlock-pass');
  check(L('after Quick exit the saved copy is still there, and locked'), true);
  await page.fill('#unlock-pass', PASS); await page.click('#unlock-btn'); await page.waitForSelector('.phase');
  await page.click('.nav-btn:has-text("Journal")');
  check(L('after Quick exit and unlock, notes are intact'), (await page.textContent('#view')).includes(NOTE));

  // tampering
  await page.evaluate(() => {
    const b = JSON.parse(localStorage.getItem('quietly.vault.v1'));
    const d = b.data; b.data = d.slice(0, 20) + (d[20] === 'A' ? 'B' : 'A') + d.slice(21);
    sessionStorage.setItem('keep', localStorage.getItem('quietly.vault.v1'));
    localStorage.setItem('quietly.vault.v1', JSON.stringify(b));
  });
  await page.reload(); await page.waitForSelector('#unlock-pass');
  await page.fill('#unlock-pass', PASS); await page.click('#unlock-btn');
  await page.waitForFunction(() => document.querySelector('.form-msg') && document.querySelector('.form-msg').textContent.length > 0);
  check(L('a tampered saved copy is refused, not opened'), await page.isVisible('#unlock-pass') && (await page.$$('.phase')).length === 0);
  await page.evaluate(() => { localStorage.setItem('quietly.vault.v1', sessionStorage.getItem('keep')); sessionStorage.clear(); });
  await page.reload(); await page.waitForSelector('#unlock-pass');
  await page.fill('#unlock-pass', PASS); await page.click('#unlock-btn'); await page.waitForSelector('.phase');
  check(L('the untouched copy still opens'), true);

  // erase
  await page.click('.nav-btn:has-text("Settings")');
  await page.click('#erase-saved');
  await page.click('.dialog button:has-text("Erase it")');
  await page.waitForSelector('#start-guest');
  check(L('erase: back to the first page with no saved copy'), (await page.textContent('h2')).includes('Ready when you are') && !(await page.evaluate(() => localStorage.getItem('quietly.vault.v1'))));
  await ctx.close();

  // ---------- restore the backup on a "different device" (empty storage)
  ctx = await newContext(browser);
  page = await ctx.newPage(); watch(page, bag);
  await page.goto(url); await page.waitForSelector('#open-backup');
  await page.click('#open-backup');
  await page.setInputFiles('#backup-file', backupPath);
  await page.fill('#backup-pass', 'not the passphrase'); await page.click('#backup-btn');
  await page.waitForFunction(() => document.querySelector('.form-msg') && document.querySelector('.form-msg').textContent.length > 0);
  check(L('backup with a wrong passphrase is refused'), (await page.textContent('.form-msg')).includes('doesn’t match') && (await page.$$('.phase')).length === 0);
  fs.writeFileSync(path.join(SCRATCH, 'not-a-backup.json'), '{"hello":"world"}');
  await page.setInputFiles('#backup-file', path.join(SCRATCH, 'not-a-backup.json'));
  await page.fill('#backup-pass', PASS); await page.click('#backup-btn');
  await page.waitForFunction(() => /isn’t a Quietly save file/.test(document.querySelector('.form-msg').textContent));
  check(L('a file that is not a backup is refused politely'), true);
  fs.writeFileSync(path.join(SCRATCH, 'evil-iterations.json'), JSON.stringify({ ...backup, iter: 999999999 }));
  await page.setInputFiles('#backup-file', path.join(SCRATCH, 'evil-iterations.json'));
  await page.fill('#backup-pass', PASS); await page.click('#backup-btn');
  await page.waitForFunction(() => /isn’t a Quietly save file/.test(document.querySelector('.form-msg').textContent));
  check(L('a backup asking for a huge amount of work is refused (cannot freeze the browser)'), true);
  await page.setInputFiles('#backup-file', backupPath);
  await page.fill('#backup-pass', PASS); await page.click('#backup-btn');
  await page.waitForSelector('.phase');
  check(L('the real backup opens on a fresh device'), true);
  await page.click('.nav-btn:has-text("Journal")');
  check(L('restored notes are all there'), (await page.textContent('#view')).includes(NOTE));
  await page.waitForFunction(() => !!localStorage.getItem('quietly.vault.v1'));
  check(L('restoring also saves it on the new device'), true);
  await ctx.close();

  // ---------- guest turns into saved, later
  ctx = await newContext(browser);
  page = await ctx.newPage(); watch(page, bag);
  await page.goto(url); await page.waitForSelector('#start-guest'); await page.click('#start-guest');
  await runIntake(page);
  await page.click('.nav-btn:has-text("Journal")');
  await page.fill('textarea[aria-label="New note"]', 'written as a guest');
  await page.click('button:has-text("Save note")'); await page.waitForSelector('.note-card');
  await page.click('.nav-btn:has-text("Settings")');
  await page.click('#save-here');
  await page.fill('#set-1', PASS); await page.fill('#set-2', PASS); await page.check('#set-agree');
  await page.click('.dialog button:has-text("Lock it and save")');
  await page.waitForSelector('#backup-download');
  check(L('a guest can start saving later; settings switch to the saved view'), (await page.textContent('#saving')).includes('saved on this device'));
  await page.reload(); await page.waitForSelector('#unlock-pass');
  await page.fill('#unlock-pass', PASS); await page.click('#unlock-btn'); await page.waitForSelector('.phase');
  await page.click('.nav-btn:has-text("Journal")');
  check(L('what was written as a guest is kept after unlocking'), (await page.textContent('#view')).includes('written as a guest'));
  await ctx.close();

  // ---------- idle lock (fake clock)
  ctx = await newContext(browser);
  page = await ctx.newPage(); watch(page, bag);
  let clockOk = true;
  try { await page.clock.install(); } catch { clockOk = false; }
  if (clockOk) {
    await page.goto(url); await page.waitForSelector('#save-open'); await page.click('#save-open');
    await page.fill('#new-1', PASS); await page.fill('#new-2', PASS); await page.check('#new-agree'); await page.click('#create-btn');
    await page.waitForSelector('.intake');
    await page.clock.fastForward('11:00');
    await page.waitForSelector('#unlock-pass');
    check(L('after 10 idle minutes the saved session locks itself'), (await page.textContent('.notice')).includes('Locked after a period of inactivity'));
  } else {
    console.log('SKIP idle-lock check (no fake clock in this Playwright)');
  }
  await ctx.close();

  // ---------- browser refuses to store anything (like some private windows)
  ctx = await newContext(browser);
  await ctx.addInitScript(() => {
    Storage.prototype.setItem = function () { throw new DOMException('blocked', 'QuotaExceededError'); };
  });
  page = await ctx.newPage(); watch(page, bag);
  await page.goto(url); await page.waitForSelector('#save-open'); await page.click('#save-open');
  check(L('blocked storage: the create form warns about it'), (await page.textContent('#view')).includes('isn’t letting the site keep anything'));
  await page.fill('#new-1', PASS); await page.fill('#new-2', PASS); await page.check('#new-agree'); await page.click('#create-btn');
  await page.waitForSelector('.intake');
  check(L('blocked storage: the header says it is not saved'), (await page.textContent('#save-status')).includes('Not saved'));
  await runIntake(page);
  await page.click('.nav-btn:has-text("Settings")');
  check(L('blocked storage: settings warns and still offers a backup'), (await page.textContent('#saving')).includes('blocking the site from saving') && await page.isVisible('#backup-download'));
  const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('#backup-download')]);
  const p2 = path.join(SCRATCH, 'backup-blocked-' + name + '.json'); await dl2.saveAs(p2);
  check(L('blocked storage: the backup file is still produced and locked'), JSON.parse(fs.readFileSync(p2, 'utf8')).app === 'quietly');
  await ctx.close();

  // ---------- tip-jar and sponsor cards beside the page
  {
    const rctx = await newContext(browser);
    await rctx.route('https://ko-fi.com/**', (r) => r.fulfill({ status: 200, contentType: 'text/html', body: '<h1>tip jar</h1>' }));
    try { await rctx.grantPermissions(['clipboard-read', 'clipboard-write']); } catch { /* the page falls back to another way of copying */ }
    const rp = await rctx.newPage(); watch(rp, bag);
    await rp.goto(url); await rp.waitForSelector('#start-guest');
    check(L('cards: none on the first page, even on a wide screen'), (await railInfo(rp)).shown.length === 0);
    check(L('cards: the first page says the cards exist and are plain links'), /tip jar/i.test(await rp.textContent('.gate-copy')) && !/No ads\b/.test(await rp.textContent('.promises')));
    await rp.click('#start-guest'); await rp.waitForSelector('.intake');
    check(L('cards: none during the questions'), (await railInfo(rp)).shown.length === 0);
    await runIntake(rp);

    let info = await railInfo(rp);
    check(L('cards: both show beside the guide on a 1280 screen'), info.shown.length === 2 && info.shown.some((c) => c.side === 'left') && info.shown.some((c) => c.side === 'right'), JSON.stringify(info.cards));
    const left = info.cards.find((c) => c.side === 'left'), right = info.cards.find((c) => c.side === 'right');
    check(L('cards: inside the window, clear of the page text, below the header'),
      left.l >= 8 && right.r <= info.vw - 8 && left.r <= info.mainL && right.l >= info.mainR && left.t >= info.navBottom && right.t >= info.navBottom && !info.sideways, JSON.stringify(info));
    check(L('cards: fit in a 900-tall window'), left.b <= info.vh && right.b <= info.vh, JSON.stringify(info));
    check(L('cards: the left one is the tip jar, the right one is help and ideas with the open sponsor spot under it, politely worded'),
      (await rp.textContent('.rail-left')).includes('Keep this free') && (await rp.textContent('.rail-left')).includes('never any pressure')
      && (await rp.textContent('.rail-right')).includes('Help and ideas') && (await rp.textContent('.rail-right')).includes('Sponsor spot') && (await rp.textContent('.rail-right')).includes('This space is open')
      && (await rp.textContent('.rail-right')).includes('quietly.info@gmail.com'));
    const kofi = await rp.$eval('.rail-left a.btn', (a) => ({ href: a.getAttribute('href'), target: a.target, rel: a.rel }));
    check(L('cards: Ko-fi link is exactly your page, opens a new tab, with noopener noreferrer'), kofi.href === 'https://ko-fi.com/tuxvo' && kofi.target === '_blank' && /noopener/.test(kofi.rel) && /noreferrer/.test(kofi.rel), JSON.stringify(kofi));
    const mail = await rp.$eval('.rail-right a.btn', (a) => a.getAttribute('href'));
    check(L('cards: the Email us button is a mailto: link to your address with a subject'), mail === 'mailto:quietly.info@gmail.com?subject=Quietly%3A%20help%2C%20ideas%20or%20sponsoring', mail);
    check(L('cards: no images, scripts, iframes or forms inside them'), (await rp.$$('.rail img, .rail script, .rail iframe, .rail form, .rail object, .rail embed, .rail [src]')).length === 0);
    check(L('cards: every link in them is https or mailto'), await rp.$$eval('.rail a', (as) => as.length === 2 && as.every((a) => /^(https:|mailto:)/.test(a.getAttribute('href')))));
    check(L('cards: text is readable (contrast at least 4.5:1)'),
      (await contrast(rp, '.rail-slot p')) >= 4.5 && (await contrast(rp, '.rail-note')) >= 4.5 && (await contrast(rp, '.rail-card p')) >= 4.5 && (await contrast(rp, '.rail-btn')) >= 4.5);
    check(L('cards: come after the page content in reading order'), await rp.evaluate(() => [...document.querySelectorAll('.rail')].every((r) => document.getElementById('view').compareDocumentPosition(r) & Node.DOCUMENT_POSITION_FOLLOWING)));
    check(L('cards: the sponsor box has a solid border, exactly like the Ko-fi box'), await rp.evaluate(() => {
      const a = getComputedStyle(document.querySelector('.rail-left .rail-card')), b = getComputedStyle(document.querySelector('.rail-right .rail-slot'));
      return ['Top', 'Right', 'Bottom', 'Left'].every((side) => b['border' + side + 'Style'] === 'solid' && b['border' + side + 'Width'] === a['border' + side + 'Width'] && b['border' + side + 'Color'] === a['border' + side + 'Color']);
    }));
    check(L('cards: the help email is above the sponsor spot, the address appears once, and it warns that the message stays in sent mail'), await rp.evaluate(() => {
      const r = document.querySelector('.rail-right'), heads = [...r.querySelectorAll('h2')].map((x) => x.textContent), text = r.textContent;
      return heads[0] === 'Help and ideas' && heads[1] === 'This space is open' && text.split('quietly.info@gmail.com').length === 2 && /sent mail/.test(text);
    }));
    check(L('tab icon is the very same drop as the logo, with no tile behind it'), await rp.evaluate(() => {
      const d = document.querySelector('.brand .mark path').getAttribute('d');
      const icon = decodeURIComponent(document.querySelector('link[rel=icon]').href);
      return icon.includes('d="' + d + '"') && !icon.includes('<rect') && !icon.includes('stroke=');
    }));
    // the header and tabs stay at the top, and so do the cards, while the page scrolls
    await rp.evaluate(() => window.scrollTo(0, 1200));
    await rp.waitForTimeout(150);
    const stuck = await rp.evaluate(() => {
      const c = document.querySelector('.chrome').getBoundingClientRect(), nav = document.getElementById('nav').getBoundingClientRect(), br = document.querySelector('.brand').getBoundingClientRect();
      return { y: Math.round(scrollY), top: c.top, navTop: Math.round(nav.top), navH: Math.round(nav.height), navBottom: Math.round(nav.bottom), brandTop: Math.round(br.top), tabs: [...document.querySelectorAll('.nav-btn')].every((b) => b.getBoundingClientRect().top >= 0 && b.getBoundingClientRect().height > 0) };
    });
    const infoScrolled = await railInfo(rp);
    check(L('the header, the icon and the tabs stay at the top while scrolling'), stuck.y > 500 && stuck.top === 0 && stuck.navTop >= 0 && stuck.navBottom <= 140 && stuck.brandTop >= 0 && stuck.tabs, JSON.stringify(stuck));
    check(L('the cards also stay in view while scrolling, in the same place'), infoScrolled.shown.length === 2 && infoScrolled.cards.every((c) => c.t >= stuck.navBottom) && Math.abs(infoScrolled.cards[0].t - right.t) < 2, JSON.stringify(infoScrolled.cards));
    await rp.evaluate(() => window.scrollTo(0, 0));
    if (name === 'single') { await shot(rp, '25-v12-home-wide'); await rp.click('.nav-btn:has-text("Settings")'); await shot(rp, '26-v12-settings-wide'); await rp.click('.nav-btn:has-text("Guide")'); }

    // keyboard: both buttons can be reached with Tab, after the page content
    const seen = [];
    await rp.evaluate(() => { document.activeElement && document.activeElement.blur(); window.scrollTo(0, 0); });
    for (let i = 0; i < 120 && seen.length < 3; i++) {
      await rp.keyboard.press('Tab');
      const where = await rp.evaluate(() => { const a = document.activeElement; return a && a.closest('.rail') ? (a.closest('.rail-left') ? 'left' : 'right') + ':' + (a.textContent || '').trim().slice(0, 20) : ''; });
      if (where) seen.push(where);
    }
    check(L('cards: keyboard reaches the Ko-fi link, then the email button, then the copy button'), seen.length === 3 && seen[0].startsWith('left:Support') && seen[1].startsWith('right:Email') && seen[2].startsWith('right:Copy'), JSON.stringify(seen));

    // copy the address
    await rp.click('.rail-copy');
    await rp.waitForSelector('.toast');
    check(L('cards: "Copy the address" confirms'), (await rp.textContent('#toasts')).includes('Copied'));

    // the tip-jar link opens a separate tab and leaves this one alone
    const [popup] = await Promise.all([rctx.waitForEvent('page'), rp.click('.rail-left a.btn')]);
    await popup.waitForLoadState();
    check(L('cards: the Ko-fi link opens your page in a new tab and this tab stays put'), popup.url().startsWith('https://ko-fi.com/tuxvo') && rp.url() === url && await rp.isVisible('.rail-left'), popup.url() + ' | ' + rp.url());
    check(L('cards: the new tab cannot reach back to this one (window.opener is empty)'), await popup.evaluate(() => window.opener === null));
    await popup.close();

    // the cards, the new tab names, and the list styling, tab by tab
    const missing = [], oldNames = [];
    const tabs = [['Pause', '.clock'], ['Decode', 'h1'], ['Journal', 'h1'], ['Safety', 'h1'], ['Resources', 'h1'], ['Settings', '#saving'], ['Guide', '.phase']];
    for (const [label, wait] of tabs) {
      await rp.click(`.nav-btn:has-text("${label}")`); await rp.waitForSelector(wait);
      const i = await railInfo(rp);
      if (i.shown.length !== 2 || i.sideways) missing.push(label);
      if (/Urge help|They contacted me|urge help/.test(await rp.evaluate(() => document.body.innerText))) oldNames.push(label);
    }
    check(L('cards: shown on all seven tabs'), missing.length === 0, JSON.stringify(missing));
    check(L('tabs are Guide, Pause, Decode, Journal, Safety, Resources, Settings'),
      JSON.stringify(await rp.$$eval('.nav-btn', (b) => b.map((x) => x.textContent.trim()))) === JSON.stringify(['Guide', 'Pause', 'Decode', 'Journal', 'Safety', 'Resources', 'Settings']));
    check(L('the old names (Urge help, They contacted me) appear nowhere'), oldNames.length === 0, JSON.stringify(oldNames));
    check(L('Guide shows Pause and Decode shortcuts'), await rp.$$eval('.quick-btn strong', (e) => e.map((x) => x.textContent).join('|')) === 'Pause|Decode');
    await rp.click('.nav-btn:has-text("Pause")'); await rp.waitForSelector('.clock');
    check(L('Pause page is headed "Pause"'), (await rp.textContent('h1')) === 'Pause');
    await rp.click('.nav-btn:has-text("Decode")'); await rp.waitForSelector('.choice-btn');
    check(L('Decode page is headed "Decode"'), (await rp.textContent('h1')) === 'Decode');

    // ticked items are struck through and dimmed, in the guide and on every safety checklist
    const look = (sel) => rp.evaluate((q) => {
      const el = document.querySelector(q);
      const strike = getComputedStyle(el.querySelector(el.matches('.step') ? '.step-title' : 'strong')).textDecorationLine;
      const dim = Number(getComputedStyle(el.querySelector(el.matches('.step') ? '.step-text' : '.check-text')).opacity);
      return { struck: strike.includes('line-through'), dim: dim < 1 };
    }, sel);
    await rp.click('.nav-btn:has-text("Guide")'); await rp.waitForSelector('.phase');
    const before = await look('.step');
    await rp.click('.step >> nth=0 >> .check');
    const after = await look('.step');
    await rp.click('.step >> nth=0 >> .check');
    const undone = await look('.step');
    check(L('guide: a ticked step is struck through and dimmed, and goes back to normal when unticked'), !before.struck && !before.dim && after.struck && after.dim && !undone.struck && !undone.dim, JSON.stringify([before, after, undone]));
    await rp.click('.nav-btn:has-text("Safety")'); await rp.waitForSelector('#plan li');
    const listResults = {};
    for (const id of ['plan', 'digital', 'privacy']) {
      const first = `#${id} li >> nth=0`;
      const b = await look(`#${id} li`);
      await rp.click(`${first} >> .check`);
      const a = await look(`#${id} li`);
      await rp.click('.nav-btn:has-text("Resources")'); await rp.click('.nav-btn:has-text("Safety")'); await rp.waitForSelector('#plan li');
      const kept = await look(`#${id} li`);
      await rp.click(`${first} >> .check`);
      const u = await look(`#${id} li`);
      listResults[id] = !b.struck && !b.dim && a.struck && a.dim && kept.struck && kept.dim && !u.struck && !u.dim;
    }
    check(L('safety: all three checklists strike and dim ticked items, keep that after leaving the tab, and undo it'), Object.values(listResults).every(Boolean), JSON.stringify(listResults));
    await rp.click('.nav-btn:has-text("Guide")'); await rp.waitForSelector('.phase');

    // colors: gray only (no blue or green tint anywhere), and the logo uses the same gray
    const tinted = [], btnBad = []; let btnCount = 0;
    for (const [label, wait] of tabs) {
      await rp.click(`.nav-btn:has-text("${label}")`); await rp.waitForSelector(wait);
      const bad = await rp.evaluate(() => {
        const out = [];
        const parse = (c) => (c.match(/[\d.]+/g) || []).map(Number);
        const tint = (c) => { const [r, g, b, a = 1] = parse(c); if (a === 0) return false; const mx = Math.max(r, g, b), mn = Math.min(r, g, b); return (g === mx || b === mx) && mx - mn > 28; };
        for (const el of document.body.querySelectorAll('*')) {
          const cs = getComputedStyle(el);
          for (const prop of ['color', 'backgroundColor']) if (tint(cs[prop])) out.push(el.tagName + '.' + el.className + ' ' + prop + ' ' + cs[prop]);
          if (parseFloat(cs.borderTopWidth) > 0 && tint(cs.borderTopColor)) out.push(el.tagName + '.' + el.className + ' border ' + cs.borderTopColor);
        }
        return out.slice(0, 5);
      });
      if (bad.length) tinted.push(label + ': ' + bad.join('; '));
      const bl = await buttonLook(rp);
      btnCount += bl.count;
      if (bl.bad.length) btnBad.push(label + ': ' + bl.bad.join('; '));
    }
    check(L('colors: nothing blue or green on any tab'), tinted.length === 0, JSON.stringify(tinted));
    check(L('every button and Pause / Decode card on every tab has the same dark look (nothing bright)'), btnCount >= 20 && btnBad.length === 0, JSON.stringify({ btnCount, btnBad }));
    check(L('logo is the drop icon in the light gray, and the tab icon uses it too'), await rp.evaluate(() => {
      const paths = [...document.querySelectorAll('.brand .mark path')];
      const r = document.querySelector('.brand .mark').getBoundingClientRect();
      const icon = decodeURIComponent(document.querySelector('link[rel=icon]').href);
      return paths.length === 1 && paths[0].getAttribute('fill') === '#c5c9d1' && paths[0].getAttribute('d').length > 1500 && r.width >= 24 && r.height >= 24
        && icon.includes('c5c9d1') && icon.includes('<path') && !icon.includes('<circle') && !icon.includes('7ad9c3');
    }));
    if (name === 'single') {
      const built = fs.readFileSync(path.join(SITE, 'dist/index.html'), 'utf8');
      check(L('colors: the built page has none of the old teal values'), !/7ad9c3|10201d|2f6b5d|92e6d3|06201a|9ecbff/i.test(built) && built.includes('c5c9d1'));
    }

    // window sizes
    const sizes = [];
    for (const [w, hgt, want] of [[1279, 900, 0], [1024, 768, 0], [390, 844, 0], [1440, 900, 2], [1920, 1080, 2], [1400, 500, 0], [1400, 600, 2]]) {
      await rp.setViewportSize({ width: w, height: hgt });
      const i = await railInfo(rp);
      let ok = i.shown.length === want && !i.sideways;
      if (want === 2) ok = ok && i.shown.every((c) => c.l >= 0 && c.r <= i.vw && c.b <= i.vh);
      if (!ok) sizes.push(w + 'x' + hgt + ' showed ' + i.shown.length + (i.sideways ? ' (sideways scroll)' : ''));
    }
    check(L('cards: hidden below 1280 wide or under 560 tall, shown and inside the window on larger screens, never any sideways scroll'), sizes.length === 0, JSON.stringify(sizes));
    await rp.setViewportSize({ width: 1280, height: 900 });
    check(L('cards: hidden cards are really gone (not reachable by keyboard)'), await (async () => {
      await rp.setViewportSize({ width: 1100, height: 900 });
      const gone = await rp.evaluate(() => [...document.querySelectorAll('.rail a, .rail button')].every((e) => e.offsetParent === null));
      await rp.setViewportSize({ width: 1280, height: 900 });
      return gone;
    })());
    await rctx.close();

    // hidden whenever the screen is hidden for privacy (guest idle), and back after "Show it again"
    const ictx = await newContext(browser);
    const ip = await ictx.newPage(); watch(ip, bag);
    let ok2 = true;
    try { await ip.clock.install(); } catch { ok2 = false; }
    if (ok2) {
      await ip.goto(url); await ip.waitForSelector('#start-guest'); await ip.click('#start-guest');
      await runIntake(ip);
      check(L('cards: showing on the guide before the idle time'), (await railInfo(ip)).shown.length === 2);
      await ip.clock.fastForward('11:00');
      await ip.waitForSelector('text=Still there?');
      check(L('cards: hidden along with the screen when it hides itself for privacy'), (await railInfo(ip)).shown.length === 0);
      await ip.click('button:has-text("Show it again")'); await ip.waitForSelector('.phase');
      check(L('cards: back after "Show it again"'), (await railInfo(ip)).shown.length === 2);
    }
    await ictx.close();

    // Quick exit takes the cards away with the page
    const qctx = await newContext(browser);
    const qp = await qctx.newPage(); watch(qp, bag);
    await qp.goto(url); await qp.waitForSelector('#start-guest'); await qp.click('#start-guest'); await runIntake(qp);
    await qp.click('#quick-exit'); await qp.waitForSelector('text=ordinary site');
    check(L('cards: gone after Quick exit'), (await qp.$$('.rail')).length === 0);
    await qctx.close();

    // Esc three times does exactly what the button does, even if a late Esc arrives (browsers cancel a page load on Esc)
    {
      const ectx = await browser.newContext({ viewport: { width: 1280, height: 900 } });   // no default exit-page route, so the first trip really is cancelled
      let hits = 0;
      await ectx.route('https://www.google.com/**', (r) => { hits += 1; if (hits === 1) return r.abort('aborted'); r.fulfill({ status: 200, contentType: 'text/html', body: '<h1>ordinary site</h1>' }); });   // the first trip is cancelled, as Esc does to a page that is loading
      const ep = await ectx.newPage(); watch(ep, bag);
      await ep.goto(url); await ep.waitForSelector('#start-guest'); await ep.click('#start-guest'); await runIntake(ep);
      const fire = () => ep.evaluate(() => { const ev = new KeyboardEvent('keydown', { key: 'Escape', keyCode: 27, bubbles: true, cancelable: true }); document.body.dispatchEvent(ev); return ev.defaultPrevented; });
      const first3 = [await fire(), await fire(), await fire()];
      check(L('Esc x3: the third press is kept from the browser, the first two are left alone'), JSON.stringify(first3) === JSON.stringify([false, false, true]), JSON.stringify(first3));
      check(L('Esc x3: the page is wiped like Quick exit does'), (await ep.evaluate(() => document.body.children.length)) === 0 && (await ep.evaluate(() => document.title)) === '');
      await ep.waitForTimeout(150);
      const late = await fire();
      check(L('Esc x3: a late Esc is kept from the browser too'), late === true);
      const t0 = Date.now();
      await ep.waitForSelector('text=ordinary site', { timeout: 10000 });
      check(L('Esc x3: if the first trip is cancelled it goes again and lands on the exit page'), ep.url().startsWith('https://www.google.com/') && hits >= 2, 'hits ' + hits);
      check(L('Esc x3: the second trip starts soon after the late Esc, not after the long backstop'), Date.now() - t0 < 2500, String(Date.now() - t0));
      await ectx.close();
    }
  }

  // ---------- phone layout
  const mctx = await newContext(browser, { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
  const m = await mctx.newPage();
  await m.goto(url); await m.waitForSelector('#start-guest');
  check(L('phone: no sideways scrolling on the first page'), !(await m.evaluate(() => document.documentElement.scrollWidth > innerWidth)));
  check(L('phone: the Start button is above the fold'), await m.evaluate(() => document.getElementById('start-guest').getBoundingClientRect().top < innerHeight));
  if (name === 'single') await shot(m, '23-v11-gate-mobile');
  await m.click('#save-open'); await m.waitForSelector('#new-1');
  check(L('phone: no sideways scrolling on the create form'), !(await m.evaluate(() => document.documentElement.scrollWidth > innerWidth)));
  if (name === 'single') await shot(m, '24-v11-create-mobile', { fullPage: true });
  // the header and tabs stay at the top while scrolling, on the phone too
  const m2 = await mctx.newPage();
  await m2.goto(url); await m2.waitForSelector('#start-guest'); await m2.click('#start-guest'); await m2.waitForSelector('.intake'); await runIntake(m2);
  await m2.evaluate(() => window.scrollTo(0, 1500));
  await m2.waitForTimeout(150);
  const ms = await m2.evaluate(() => { const c = document.querySelector('.chrome').getBoundingClientRect(); return { y: Math.round(scrollY), top: c.top, bottom: Math.round(c.bottom), nav: Math.round(document.getElementById('nav').getBoundingClientRect().height), brand: Math.round(document.querySelector('.brand').getBoundingClientRect().top), sideways: document.documentElement.scrollWidth > innerWidth }; });
  check(L('phone: the header and tabs stay at the top while scrolling'), ms.y > 500 && ms.top === 0 && ms.nav > 0 && ms.brand >= 0 && ms.bottom < 200 && !ms.sideways, JSON.stringify(ms));
  if (name === 'single') await shot(m2, '27-v13-phone-scrolled');
  await mctx.close();

  // ---------- no errors anywhere
  const unexpected = bag.errors.filter((e) => !/Executing inline script violates|violates the following Content Security Policy|Failed to load resource: .*(blocked|QuotaExceeded)/.test(e));
  check(L('no console or page errors during all of the above'), unexpected.length === 0, JSON.stringify(unexpected));
  if (name !== 'multi') check(L('no network request other than the page itself, in the whole run'), bag.requests.length === 0, JSON.stringify(bag.requests));
  check(L('nothing was ever requested from another website'), bag.requests.every((r) => new URL(r).hostname === 'localhost' || new URL(r).hostname === 'www.google.com'), JSON.stringify(bag.requests));
  server.close();
}

(async () => {
  if (!fs.existsSync(path.join(SITE, 'dist/index.html'))) throw new Error('Run "node tools/build.js" first.');
  const browser = await chromium.launch();
  await suite(browser, 'single', startSingle(8831), { full: true });
  await suite(browser, 'worker', startWorker(8832), { full: true });
  await suite(browser, 'multi', startMulti('root', 8833).then(({ server, url }) => ({ server, url })), { full: false });
  const passed = results.filter(Boolean).length;
  console.log(`\n${passed}/${results.length} checks passed`);
  await browser.close();
  fs.rmSync(SCRATCH, { recursive: true, force: true });
  if (passed !== results.length) process.exit(1);
})().catch((e) => { console.error('RUN FAILED', e); process.exit(1); });
