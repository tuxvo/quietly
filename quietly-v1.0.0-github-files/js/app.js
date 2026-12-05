import { h } from './dom.js';
import { loadContent, C } from './content.js';
import { store, wipe, flush, DEFAULT_EXIT } from './store.js';
import { gateView } from './views/gate.js';
import { intakeView } from './views/intake.js';
import { homeView } from './views/home.js';
import { urgeView, contactView, journalView } from './views/tools.js';
import { safetyView, resourcesView } from './views/safety.js';
import { settingsView } from './views/settings.js';
import { mountRails } from './views/rails.js';

const VIEWS = {
  gate: gateView,
  intake: intakeView,
  home: homeView,
  urge: urgeView,
  contact: contactView,
  journal: journalView,
  safety: safetyView,
  resources: resourcesView,
  settings: settingsView,
};

const NAV = [
  ['home', 'Guide'],
  ['urge', 'Pause'],
  ['contact', 'Decode'],
  ['journal', 'Journal'],
  ['safety', 'Safety'],
  ['resources', 'Resources'],
  ['settings', 'Settings'],
];

// The side cards (tip jar and sponsor spot) show on every tab, on wide screens. Not on the first page or the questions,
// and not while the screen is locked or hidden.
const NO_RAILS = new Set(['gate', 'intake']);

const main = document.getElementById('view');
const nav = document.getElementById('nav');
const statusEl = document.getElementById('save-status');
let current = { view: 'gate', params: {} };
let currentNode = null;
const rails = mountRails();

// ------------------------------------------------------------ navigation

function go(view, params = {}) {
  current = { view, params };
  render();
}

let firstRender = true;

function render() {
  if (currentNode && currentNode._cleanup) currentNode._cleanup();
  const build = VIEWS[current.view];
  currentNode = build(ctx, current.params);
  main.replaceChildren(currentNode);
  drawNav();
  rails.show(store.mode !== 'none' && !NO_RAILS.has(current.view));

  const section = current.params.section && document.getElementById(current.params.section);
  if (section) {
    section.scrollIntoView({ block: 'start' });
  } else {
    window.scrollTo(0, 0);
    // Move focus to the new page's heading when someone navigates, but not when the site first opens:
    // keyboard users should start at the very top (Skip to content, then Quick exit).
    const heading = main.querySelector('h1');
    if (heading && !firstRender) heading.focus({ preventScroll: true });
  }
  firstRender = false;
}

function drawNav() {
  const show = store.mode !== 'none' && store.data.rel && current.view !== 'intake' && current.view !== 'gate';
  nav.hidden = !show;
  if (!show) { nav.replaceChildren(); return; }
  nav.replaceChildren(...NAV.map(([id, label]) => h('button', {
    type: 'button', class: 'nav-btn', 'aria-current': current.view === id ? 'page' : null,
    onclick: () => go(id),
  }, label)));
}

// "Skip to content" is for keyboard and screen-reader users: it appears when you press Tab, and jumps past the menu.
document.querySelector('.skip').addEventListener('click', (e) => {
  e.preventDefault();
  const target = main.querySelector('h1') || main;
  target.focus({ preventScroll: true });
  main.scrollIntoView({ block: 'start' });
});

// ------------------------------------------------------------ session

function enter() {
  watchIdle();
  go(store.data.rel ? 'home' : 'intake');
}

/** Lock (saved mode) or erase (guest mode) and return to the first page. Anything saved on the device stays saved, and locked. */
async function signOut(notice = '') {
  try { await flush(); } catch { /* ignore */ }
  stopIdle();
  wipe();
  statusEl.textContent = '';
  go('gate', { notice });
}

// ------------------------------------------------------------ quick exit

// Settings only accepts https addresses, but this checks again at the moment of use, so a damaged or hand-edited
// saved value can never send the browser anywhere else (javascript:, data:, http:).
function exitAddress() {
  try {
    const url = new URL((store.data.prefs && store.data.prefs.exitUrl) || DEFAULT_EXIT);
    return url.protocol === 'https:' ? url.href : DEFAULT_EXIT;
  } catch {
    return DEFAULT_EXIT;
  }
}

let leaving = false;
let exitTarget = '';
let exitTimer = null;

function leaveNow(retriesLeft) {
  clearTimeout(exitTimer);
  location.replace(exitTarget);
  // Still here a few seconds later means the trip was cancelled (or is very slow), so go again.
  if (retriesLeft > 0) exitTimer = setTimeout(() => leaveNow(retriesLeft - 1), 3000);
}

function quickExit() {
  if (leaving) return;
  leaving = true;
  exitTarget = exitAddress();
  flush();                          // best effort: a change made a moment ago is stored while the page leaves
  wipe();
  document.body.replaceChildren();
  document.title = '';
  leaveNow(2);
}

document.getElementById('quick-exit').addEventListener('click', quickExit);

// Esc three times does the same as the button. One catch: browsers treat Esc as "stop loading this page", so an Esc that lands
// while the trip has started cancels it and leaves a blank page. So the third press and any Esc after it are kept from the
// browser, and if one still slips through, the trip is started again once the keys stop.
const isEsc = (e) => e.key === 'Escape' || e.key === 'Esc' || e.keyCode === 27;
let escTimes = [];
document.addEventListener('keydown', (e) => {
  if (!isEsc(e)) return;
  if (leaving) {
    e.preventDefault();
    e.stopPropagation();
    clearTimeout(exitTimer);
    exitTimer = setTimeout(() => leaveNow(1), 400);
    return;
  }
  if (e.repeat) return;
  const now = Date.now();
  escTimes = escTimes.filter((t) => now - t < 1500);
  escTimes.push(now);
  if (escTimes.length >= 3) { e.preventDefault(); quickExit(); }
}, true);
['keyup', 'keypress'].forEach((type) => document.addEventListener(type, (e) => { if (leaving && isEsc(e)) e.preventDefault(); }, true));

// ------------------------------------------------------------ lock when idle

let idleTimer = null;
let idleBound = false;

function idleMs() {
  const m = Number(store.data.prefs && store.data.prefs.lockMin) || 10;
  return m * 60 * 1000;
}

function bump() {
  if (store.mode === 'none') return;
  clearTimeout(idleTimer);
  idleTimer = setTimeout(onIdle, idleMs());
}

async function onIdle() {
  if (store.mode === 'local') {
    await signOut('Locked after a period of inactivity to keep your notes private. Your progress is still saved on this device.');
  } else if (store.mode === 'guest') {
    rails.show(false);
    main.replaceChildren(h('section', { class: 'card gate-card center stack' },
      h('h1', { text: 'Still there?' }),
      h('p', { text: 'The screen is hidden for your privacy.' }),
      h('button', { type: 'button', class: 'btn primary', onclick: () => { render(); bump(); } }, 'Show it again')));
  }
}

function watchIdle() {
  if (!idleBound) {
    ['pointerdown', 'keydown', 'scroll', 'touchstart'].forEach((ev) => document.addEventListener(ev, bump, { passive: true }));
    idleBound = true;
  }
  bump();
}

function stopIdle() { clearTimeout(idleTimer); }

// ------------------------------------------------------------ save status

store.onStatus = (state) => {
  if (store.mode !== 'local') { statusEl.textContent = ''; statusEl.classList.remove('err'); return; }
  statusEl.textContent = state === 'saving' ? 'Saving…'
    : state === 'saved' ? 'Saved on this device'
      : state === 'blocked' ? 'Not saved: this browser blocked it. Download a backup in Settings.'
        : 'Not saved. Retrying…';
  statusEl.classList.toggle('err', state === 'error' || state === 'blocked');
  if (state === 'error') setTimeout(flush, 4000);
};

// Make sure the last change is stored if the person switches tabs or closes the page.
document.addEventListener('visibilitychange', () => { if (document.hidden) flush(); });

// ------------------------------------------------------------ start

const ctx = { store, go, enter, signOut, refreshIdle: bump };

async function boot() {
  try {
    await loadContent();
  } catch {
    main.replaceChildren(h('p', { class: 'notice', text: 'Couldn’t load the guide. Refresh the page and try again.' }));
    return;
  }
  document.title = C.core.app.name;
  document.getElementById('brand-name').textContent = C.core.app.name;
  wipe();
  go('gate');
}

boot();
