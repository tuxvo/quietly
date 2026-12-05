// Bits shared by the first page and Settings for "save on this device".

import { h } from '../dom.js';

/** Two passphrase boxes and the "no reset" tick box. read() returns the passphrase, or null after showing what is wrong. */
export function newPassphraseFields(prefix = 'np') {
  const p1 = h('input', { id: prefix + '-1', type: 'password', autocomplete: 'new-password', maxlength: '200', spellcheck: 'false' });
  const p2 = h('input', { id: prefix + '-2', type: 'password', autocomplete: 'new-password', maxlength: '200', spellcheck: 'false' });
  const agree = h('input', { id: prefix + '-agree', type: 'checkbox' });
  const msg = h('p', { class: 'form-msg', role: 'alert' });

  const node = h('div', { class: 'stack' },
    h('div', { class: 'field' },
      h('label', { for: prefix + '-1' }, 'Choose a passphrase'),
      p1,
      h('p', { class: 'hint' }, 'At least 10 characters. Four random words beat a short, complicated password.')),
    h('div', { class: 'field' }, h('label', { for: prefix + '-2' }, 'Type it again'), p2),
    h('label', { class: 'check-row', for: prefix + '-agree' }, agree,
      h('span', {}, 'I know there’s no reset. If I lose this passphrase, my saved progress is gone for good.')),
    msg);

  function read() {
    msg.textContent = '';
    if (p1.value.length < 10) { msg.textContent = 'Use at least 10 characters. Four random words work well.'; p1.focus(); return null; }
    if (p1.value !== p2.value) { msg.textContent = 'The two passphrases don’t match.'; p2.focus(); return null; }
    if (!agree.checked) { msg.textContent = 'Tick the box to confirm you know there’s no reset.'; return null; }
    return p1.value;
  }

  return {
    node,
    read,
    focus: () => p1.focus(),
    clear: () => { p1.value = ''; p2.value = ''; },
  };
}

/** Reads a chosen file as text. Backup files are small, so anything over 6 MB is refused. */
export function readFileText(file) {
  return new Promise((resolve, reject) => {
    if (!file) { reject(new Error('Choose a backup file first.')); return; }
    if (file.size > 6000000) { reject(new Error('That file is too big to be a Quietly backup.')); return; }
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Couldn’t read that file.'));
    reader.readAsText(file);
  });
}
