import { h, icon, confirmDialog } from '../dom.js';
import { store, startGuest, startLocal, startSaving } from '../store.js';
import { cryptoAvailable, storageAvailable, hasVault, unlockVault, restoreBackup, eraseVault } from '../vault.js';
import { newPassphraseFields, readFileText } from './vaultui.js';

const PROMISES = [
  ['No account, email or real name.', 'There’s nothing to sign up for.'],
  ['Nothing leaves your device.', 'There’s no server behind this page, so your answers, checklist and notes never get sent anywhere. No ad networks, trackers or analytics, and nothing loads from other websites.'],
  ['Saving is your choice.', 'By default nothing is saved, and it all disappears when you close this tab. If you want to keep your progress, you can save it on this device, locked with a passphrase only you know.'],
  ['Quick exit.', 'The button at the top right, or Esc three times, wipes this page and jumps to another site. It also locks itself after 10 idle minutes.'],
];

/** The first page: start without saving, save on this device, unlock what was saved, or open a backup file. */
export function gateView(ctx, params = {}) {
  const canLock = cryptoAvailable();
  const card = h('div', { class: 'card gate-card stack' });
  let panel = 'main';          // main | create | backup
  let notice = params.notice || '';

  function startWithoutSaving() { startGuest(); ctx.enter(); }

  function noticeNode() {
    return notice ? h('p', { class: 'notice', role: 'status' }, notice) : null;
  }

  // ---------------------------------------------------------- unlock what is saved here
  function unlockForm() {
    const pass = h('input', { id: 'unlock-pass', type: 'password', autocomplete: 'current-password', maxlength: '200', required: true, spellcheck: 'false' });
    const msg = h('p', { class: 'form-msg', role: 'alert' });
    const btn = h('button', { type: 'submit', class: 'btn primary block', id: 'unlock-btn' }, 'Unlock my saved progress');
    return h('form', {
      class: 'stack',
      onsubmit: async (e) => {
        e.preventDefault();
        msg.textContent = '';
        btn.disabled = true;
        btn.textContent = 'Unlocking…';
        try {
          const payload = await unlockVault(pass.value);
          pass.value = '';
          startLocal(payload);
          store.onStatus('saved');
          ctx.enter();
        } catch (err) {
          msg.textContent = err.message;
          btn.disabled = false;
          btn.textContent = 'Unlock my saved progress';
          pass.select();
        }
      },
    },
    h('div', { class: 'field' }, h('label', { for: 'unlock-pass' }, 'Your passphrase'), pass),
    msg, btn);
  }

  // ---------------------------------------------------------- make a new saved copy
  function createForm() {
    const fields = newPassphraseFields('new');
    const btn = h('button', { type: 'submit', class: 'btn primary block', id: 'create-btn' }, 'Lock it and start');
    const form = h('form', {
      class: 'stack',
      onsubmit: async (e) => {
        e.preventDefault();
        const pass = fields.read();
        if (pass === null) return;
        btn.disabled = true;
        btn.textContent = 'Locking…';
        try {
          startGuest();
          await startSaving(pass);
          fields.clear();
          ctx.enter();
        } catch (err) {
          store.mode = 'none';
          notice = err.message;
          btn.disabled = false;
          btn.textContent = 'Lock it and start';
          draw();
        }
      },
    },
    h('p', { class: 'muted' }, 'Your progress stays on this device, locked with this passphrase. Nothing gets sent anywhere.'),
    storageAvailable() ? null : h('p', { class: 'notice' }, 'Heads up: this browser isn’t letting the site keep anything (private windows often do this). You can still lock your progress and download a backup file before you leave.'),
    fields.node, btn);
    return { form, focus: fields.focus };
  }

  // ---------------------------------------------------------- open a backup file
  function backupForm() {
    const file = h('input', { id: 'backup-file', type: 'file', accept: '.json,application/json' });
    const pass = h('input', { id: 'backup-pass', type: 'password', autocomplete: 'current-password', maxlength: '200', spellcheck: 'false' });
    const msg = h('p', { class: 'form-msg', role: 'alert' });
    const btn = h('button', { type: 'submit', class: 'btn primary block', id: 'backup-btn' }, 'Open the backup');
    return h('form', {
      class: 'stack',
      onsubmit: async (e) => {
        e.preventDefault();
        msg.textContent = '';
        try {
          const text = await readFileText(file.files[0]);
          if (!pass.value) throw new Error('Type the passphrase this backup was locked with.');
          if (hasVault()) {
            const yes = await confirmDialog({
              title: 'Replace what’s saved here?',
              text: 'Opening this backup will replace the progress saved on this device.',
              confirmLabel: 'Replace it', danger: true,
            });
            if (!yes) return;
          }
          btn.disabled = true;
          btn.textContent = 'Opening…';
          const payload = await restoreBackup(text, pass.value);
          pass.value = '';
          startLocal(payload);
          store.onStatus('saved');
          ctx.enter();
        } catch (err) {
          msg.textContent = err.message;
          btn.disabled = false;
          btn.textContent = 'Open the backup';
        }
      },
    },
    h('p', { class: 'muted' }, 'Pick the file you downloaded from Settings and type the passphrase it was locked with.'),
    h('div', { class: 'field' }, h('label', { for: 'backup-file' }, 'Backup file'), file),
    h('div', { class: 'field' }, h('label', { for: 'backup-pass' }, 'Its passphrase'), pass),
    msg, btn);
  }

  async function eraseSaved() {
    const yes = await confirmDialog({
      title: 'Erase the saved copy?',
      text: 'This deletes the progress saved on this device for good. Backup files you downloaded aren’t affected.',
      confirmLabel: 'Erase it', danger: true,
    });
    if (!yes) return;
    eraseVault();
    notice = 'The saved copy on this device was erased.';
    panel = 'main';
    draw();
  }

  const back = () => h('button', { type: 'button', class: 'link', onclick: () => { panel = 'main'; notice = ''; draw(); } }, 'Back');

  // ---------------------------------------------------------- the card
  function draw() {
    const saved = hasVault();
    let focus = null;

    if (panel === 'create') {
      const c = createForm();
      focus = c.focus;
      card.replaceChildren(...[noticeNode(), h('h2', { text: 'Save my progress on this device' }), c.form, h('div', { class: 'linkrow' }, back())].filter(Boolean));
    } else if (panel === 'backup') {
      const f = backupForm();
      card.replaceChildren(...[noticeNode(), h('h2', { text: 'Open a backup file' }), f, h('div', { class: 'linkrow' }, back())].filter(Boolean));
    } else if (saved) {
      const f = unlockForm();
      focus = () => f.querySelector('input').focus();
      card.replaceChildren(...[
        noticeNode(),
        h('h2', { text: 'Welcome back' }),
        h('p', { class: 'muted', text: 'Your progress is saved on this device, locked with your passphrase.' }),
        f,
        h('div', { class: 'divider' }, h('span', {}, 'or')),
        h('button', { type: 'button', class: 'btn block', id: 'start-guest', onclick: startWithoutSaving }, 'Start fresh without saving'),
        h('div', { class: 'linkrow' },
          canLock ? h('button', { type: 'button', class: 'link', id: 'open-backup', onclick: () => { panel = 'backup'; notice = ''; draw(); } }, 'Open a backup file') : null,
          h('button', { type: 'button', class: 'link', id: 'erase-saved', onclick: eraseSaved }, 'Erase what’s saved here')),
      ].filter(Boolean));
    } else {
      card.replaceChildren(...[
        noticeNode(),
        h('h2', { text: 'Ready when you are' }),
        h('p', { class: 'muted', text: 'No sign-in. Answer a few questions and get a guide that fits your situation.' }),
        h('button', { type: 'button', class: 'btn primary block', id: 'start-guest', onclick: startWithoutSaving }, 'Start the guide'),
        h('p', { class: 'hint center' }, 'Nothing is saved. It all disappears when you close this tab.'),
        canLock ? h('div', { class: 'divider' }, h('span', {}, 'or keep your progress')) : null,
        canLock ? h('button', { type: 'button', class: 'btn block', id: 'save-open', onclick: () => { panel = 'create'; notice = ''; draw(); } }, 'Save my progress on this device') : null,
        canLock ? h('div', { class: 'linkrow' }, h('button', { type: 'button', class: 'link', id: 'open-backup', onclick: () => { panel = 'backup'; notice = ''; draw(); } }, 'Open a backup file')) : null,
        canLock ? null : h('p', { class: 'hint center' }, 'Saving doesn’t work in this browser (it needs a secure https page). You can still use the guide without it.'),
      ].filter(Boolean));
    }
    if (focus && panel !== 'main') focus();
    else if (focus && saved) focus();
  }

  draw();

  return h('section', { class: 'gate start-first' },
    h('div', { class: 'gate-copy' },
      h('h1', { tabindex: '-1' }, 'A private place to plan stepping away.'),
      h('p', { class: 'lead' }, 'A step-by-step guide to going no contact with an ex, a parent, a friend or anyone else. Built to be quiet and private.'),
      h('ul', { class: 'promises' }, PROMISES.map(([t, d]) => h('li', {}, icon('lock', 16), h('div', {}, h('strong', { text: t }), ' ', d)))),
      h('p', { class: 'fineprint' }, 'One honest limit: this can’t hide your visit from someone who controls your device or network, and like any website, the company that hosts it can see that a visit happened. If you save on this device, anyone who uses this browser can tell a saved copy exists, though they can’t read it without your passphrase. If that’s a risk, use a private window on a device they can’t get to.'),
      h('p', { class: 'fineprint' }, 'On wide screens you’ll see two small columns beside the guide: a tip jar link on one side, and on the other a help email and a spot for a sponsor. They’re plain links, nothing loads until you click one, and you can ignore them.')),
    card);
}
