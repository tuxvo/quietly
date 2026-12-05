// The person's data, in memory, and the optional saving of it.
//
//   guest: kept only in this tab. Nothing is written anywhere, and it disappears when the tab closes.
//   local: also saved on this device, locked with the person's passphrase (see vault.js). No server is involved.

import { vault, saveVault, lockVault, createVault } from './vault.js';

export const DEFAULT_EXIT = 'https://www.google.com';
export const JOURNAL_MAX = 500;

export function defaultState() {
  return {
    v: 1,
    rel: null,              // ex | parent | friend | other
    answers: {},            // answers to the follow-up questions for that path
    stage: null,            // stage_deciding | stage_preparing | stage_started
    safety: null,           // yes | unsure | no
    startDate: null,        // yyyy-MM-dd, the first day of no contact
    done: {},               // step id -> true
    checks: {},             // safety checklist item id -> true
    reasons: [],
    reality: [],
    urges: 0,               // urges waited out
    contacts: [],           // contact log
    prefs: { exitUrl: DEFAULT_EXIT, lockMin: 10 },
  };
}

export const store = {
  mode: 'none',             // none | guest | local
  data: defaultState(),
  journal: [],
  onStatus: () => {},
  _timer: null,
  _dirty: false,
  _chain: Promise.resolve(),
};

function merge(saved) {
  const base = defaultState();
  return { ...base, ...saved, prefs: { ...base.prefs, ...(saved && saved.prefs ? saved.prefs : {}) } };
}

export function startGuest() {
  store.mode = 'guest';
  store.data = defaultState();
  store.journal = [];
}

/** Continue with what was unlocked or restored: { state, journal }. */
export function startLocal(payload) {
  store.mode = 'local';
  store.data = merge(payload && payload.state);
  store.journal = Array.isArray(payload && payload.journal) ? payload.journal : [];
  store._dirty = false;
}

/** Forget everything in memory and lock. Whatever is saved on the device stays saved (and locked). */
export function wipe() {
  clearTimeout(store._timer);
  lockVault();
  store.mode = 'none';
  store.data = defaultState();
  store.journal = [];
  store._dirty = false;
}

function snapshot() {
  return { state: store.data, journal: store.journal };
}

/** Guest to saved: lock the current answers with a new passphrase and keep going in "local" mode. */
export async function startSaving(passphrase) {
  await createVault(passphrase, snapshot());
  store.mode = 'local';
  store._dirty = false;
  store.onStatus(vault.storageOk ? 'saved' : 'blocked');
}

export function snapshotNow() { return snapshot(); }

/** Call after changing store.data or the journal. Saves a moment later (saved mode only). */
export function touch() {
  if (store.mode !== 'local') return;
  store._dirty = true;
  store.onStatus('saving');
  clearTimeout(store._timer);
  store._timer = setTimeout(flush, 700);
}

export function flush() {
  clearTimeout(store._timer);
  if (store.mode !== 'local' || !store._dirty) return store._chain;
  store._dirty = false;
  // one save at a time, in order, so an older save can never land after a newer one
  store._chain = store._chain.then(async () => {
    try {
      const ok = await saveVault(snapshot());
      store.onStatus(ok ? 'saved' : 'blocked');
    } catch (e) {
      store._dirty = true;
      store.onStatus('error', e);
    }
  });
  return store._chain;
}

// ---- journal ----

function nextNoteId() {
  return store.journal.reduce((m, n) => Math.max(m, Number(n.id) || 0), 0) + 1;
}

export function addNote(text, day) {
  if (store.journal.length >= JOURNAL_MAX) throw new Error('The journal is full (' + JOURNAL_MAX + ' notes). Delete some old notes first.');
  const entry = { id: nextNoteId(), text, at: day };
  store.journal.unshift(entry);
  touch();
  return entry;
}

export function removeNote(id) {
  store.journal = store.journal.filter((n) => n.id !== id);
  touch();
}
