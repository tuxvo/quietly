import { h, toast, modal, confirmDialog, todayString } from '../dom.js';
import { C } from '../content.js';
import { touch, DEFAULT_EXIT, startSaving, snapshotNow } from '../store.js';
import { vault, cryptoAvailable, hasVault, eraseVault, backupText } from '../vault.js';
import { newPassphraseFields } from './vaultui.js';

function download(name, text, type) {
  const blob = new Blob([text], { type });
  const a = h('a', { href: URL.createObjectURL(blob), download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

export function settingsView(ctx) {
  const { store } = ctx;
  const d = store.data;
  const track = C.tracks[d.rel];
  const saved = store.mode === 'local';

  const exitUrl = h('input', { type: 'url', id: 'exit-url', value: d.prefs.exitUrl || DEFAULT_EXIT, spellcheck: 'false', autocomplete: 'off' });
  const lock = h('select', { id: 'lock', 'aria-label': 'Lock after being idle' },
    [[5, '5 minutes'], [10, '10 minutes'], [30, '30 minutes']].map(([v, t]) => h('option', { value: String(v), selected: Number(d.prefs.lockMin) === v ? true : null }, t)));
  const start = h('input', { type: 'date', id: 'start', max: todayString(), value: d.startDate || '' });

  function savePrefs() {
    let url;
    try {
      url = new URL(exitUrl.value.trim() || DEFAULT_EXIT);
      if (url.protocol !== 'https:') throw new Error('The Quick exit address has to start with https://');
    } catch (e) {
      toast(e.message || 'That doesn’t look like a web address.', 'err');
      return;
    }
    d.prefs.exitUrl = url.href;
    d.prefs.lockMin = Number(lock.value);
    d.startDate = /^\d{4}-\d{2}-\d{2}$/.test(start.value) ? start.value : null;
    touch();
    ctx.refreshIdle();
    toast('Saved');
  }

  // A readable copy to keep. It is NOT locked, and the page says so.
  function exportData() {
    const payload = { exportedOn: todayString(), guide: d.rel, progress: d, journal: store.journal };
    download('my-data.json', JSON.stringify(payload, null, 2), 'application/json');
  }

  // The locked copy: same lock as the saved one, so it's safe anywhere (a cloud drive, an email to yourself).
  async function downloadBackup() {
    try {
      download('quietly-backup-' + todayString() + '.json', await backupText(snapshotNow()), 'application/json');
      toast('Backup downloaded');
    } catch (e) {
      toast(e.message, 'err');
    }
  }

  async function saveHere() {
    if (hasVault()) {
      const yes = await confirmDialog({
        title: 'Replace what’s saved here?',
        text: 'There’s already a saved copy on this device. Saving this session replaces it.',
        confirmLabel: 'Replace it', danger: true,
      });
      if (!yes) return;
    }
    const fields = newPassphraseFields('set');
    const pass = await modal({
      title: 'Save my progress on this device',
      body: h('div', { class: 'stack' },
        h('p', { class: 'muted', text: 'Your progress gets locked with this passphrase and stays in this browser. Nothing is sent anywhere.' }),
        fields.node),
      actions: [
        { label: 'Cancel' },
        { label: 'Lock it and save', kind: 'primary', value: () => fields.read() || false },
      ],
    });
    if (!pass || pass === 'Cancel') return;
    try {
      await startSaving(pass);
      toast(vault.storageOk ? 'Saved on this device' : 'Locked, but this browser blocked saving. Download a backup.', vault.storageOk ? '' : 'err');
      ctx.go('settings');
    } catch (e) {
      toast(e.message, 'err');
    }
  }

  async function eraseSaved() {
    const yes = await confirmDialog({
      title: 'Erase everything saved on this device?',
      text: 'This deletes your saved progress, reasons, contact log and notes from this device for good, and ends this session. Backup files you downloaded aren’t affected.',
      confirmLabel: 'Erase it', danger: true,
    });
    if (!yes) return;
    eraseVault();
    ctx.signOut('Everything saved on this device was erased.');
  }

  async function eraseGuest() {
    const yes = await confirmDialog({ title: 'Erase everything on this screen?', text: 'Your answers, progress and notes in this session will be erased.', confirmLabel: 'Erase', danger: true });
    if (yes) ctx.signOut('Everything from that session has been erased.');
  }

  return h('div', { class: 'stack-lg' },
    h('header', { class: 'page-head' }, h('h1', { tabindex: '-1', text: 'Settings' })),

    h('section', { class: 'card stack', id: 'saving' },
      h('h2', { text: 'Saving' }),
      saved
        ? h('p', {}, 'Your progress is saved on this device, locked with your passphrase. Without the passphrase, nobody can read it.')
        : h('p', {}, 'You’re using the guide without saving. Nothing is kept, so closing this tab erases everything.'),
      saved && !vault.storageOk ? h('p', { class: 'notice', role: 'status' }, 'This browser is blocking the site from saving (private windows often do this). Download a backup before you leave, or your progress will be lost.') : null,
      saved ? h('p', { class: 'hint', text: 'A backup file is how you move to another device, or get your progress back if your browser’s data gets cleared. It’s locked with the same passphrase, so it’s safe in a cloud drive.' }) : null,
      h('div', { class: 'actions' },
        saved ? h('button', { type: 'button', class: 'btn', id: 'backup-download', onclick: downloadBackup }, 'Download an encrypted backup') : null,
        saved ? h('button', { type: 'button', class: 'btn', id: 'lock-now', onclick: () => ctx.signOut('Locked. Your progress is still saved on this device.') }, 'Lock now') : null,
        !saved && cryptoAvailable() ? h('button', { type: 'button', class: 'btn primary', id: 'save-here', onclick: saveHere }, 'Save my progress on this device') : null,
        !saved ? h('button', { type: 'button', class: 'btn', onclick: () => ctx.signOut('Everything from that session has been erased.') }, 'Leave') : null),
      !saved && !cryptoAvailable() ? h('p', { class: 'hint', text: 'Saving isn’t available in this browser (it needs a secure https page).' }) : null),

    h('section', { class: 'card stack' },
      h('h2', { text: 'This guide' }),
      h('p', {}, 'Currently set up for: ', h('strong', { text: track ? track.label : 'not set' }), '.'),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn', onclick: () => ctx.go('intake') }, 'Change who it’s about, or my answers')),
      h('div', { class: 'field' }, h('label', { for: 'start' }, 'First day of no contact'), start)),

    h('section', { class: 'card stack' },
      h('h2', { text: 'Privacy' }),
      h('div', { class: 'field' },
        h('label', { for: 'exit-url' }, 'Quick exit goes to'), exitUrl,
        h('p', { class: 'hint', text: 'Pick a site that looks ordinary on your screen. It wipes this page first. It can’t clear your browser’s history, so a private window is still a good idea.' })),
      h('div', { class: 'field' }, h('label', { for: 'lock' }, saved ? 'Lock me after being idle for' : 'Hide the screen after being idle for'), lock),
      h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn primary', onclick: savePrefs }, 'Save settings'))),

    h('section', { class: 'card stack' },
      h('h2', { text: 'Your data' }),
      h('p', { class: 'muted', text: 'Download everything from this session as a plain file. It isn’t locked, so keep it somewhere private.' }),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn', onclick: exportData }, 'Download my data'),
        saved
          ? h('button', { type: 'button', class: 'btn danger', id: 'erase-saved', onclick: eraseSaved }, 'Erase everything saved here')
          : h('button', { type: 'button', class: 'btn danger', onclick: eraseGuest }, 'Erase this session'))),

    h('p', { class: 'fineprint', text: C.core.disclaimer }));
}
