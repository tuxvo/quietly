// Saving on this device, with no server involved.
//
// Everything is locked in the browser BEFORE it is written to the browser's own storage:
//   passphrase --PBKDF2-SHA256, 600,000 rounds, random salt--> 256-bit key --AES-256-GCM--> locked blob
// The site never receives the passphrase or the data: there is no server to send it to. The locked blob is the only thing
// kept (in localStorage), and the same blob is what "Download a backup" gives the person, so a backup is as private as the saved copy.
//
// The key lives only in memory while the person is unlocked. Locking, idle time and Quick exit all drop it.

const STORE_KEY = 'quietly.vault.v1';
export const ITERATIONS = 600000;
const MAX_ITERATIONS = 2000000;     // a backup file asking for more than this is refused (it could freeze the browser)
const MAX_BLOB_CHARS = 6000000;
const AAD = new TextEncoder().encode('quietly/v1');
const enc = new TextEncoder();
const dec = new TextDecoder();

/** What is unlocked right now: { key, salt, iter } or null. */
export const vault = { session: null, storageOk: true };

export class VaultError extends Error {
  constructor(code, message) { super(message); this.code = code; }   // code: wrong | damaged | unsupported | unavailable
}

// ---------------------------------------------------------------- availability

export function cryptoAvailable() {
  return Boolean(globalThis.crypto && globalThis.crypto.subtle && globalThis.crypto.getRandomValues);
}

/** True if the browser lets this site keep anything (private windows and some settings say no). */
export function storageAvailable() {
  try {
    const probe = 'quietly.probe';
    localStorage.setItem(probe, '1');
    localStorage.removeItem(probe);
    return true;
  } catch {
    return false;
  }
}

export function hasVault() {
  try { return localStorage.getItem(STORE_KEY) !== null; } catch { return false; }
}

// ---------------------------------------------------------------- small helpers

function toB64(buffer) {
  const bytes = new Uint8Array(buffer);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

function fromB64(text) {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
}

const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

function checkBlob(blob) {
  const ok = blob && typeof blob === 'object' && blob.app === 'quietly' && blob.v === 1
    && Number.isInteger(blob.iter) && blob.iter >= 100000 && blob.iter <= MAX_ITERATIONS
    && typeof blob.salt === 'string' && B64.test(blob.salt) && blob.salt.length >= 16 && blob.salt.length <= 64
    && typeof blob.iv === 'string' && B64.test(blob.iv) && blob.iv.length === 16
    && typeof blob.data === 'string' && B64.test(blob.data) && blob.data.length >= 24 && blob.data.length <= MAX_BLOB_CHARS;
  if (!ok) throw new VaultError('damaged', 'That isn’t a Quietly save file, or it’s damaged.');
}

async function deriveKey(passphrase, salt, iterations) {
  const material = await crypto.subtle.importKey('raw', enc.encode(String(passphrase).normalize('NFKC')), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']);
}

async function seal(session, payload) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: AAD }, session.key, enc.encode(JSON.stringify(payload)));
  return { app: 'quietly', v: 1, kdf: 'PBKDF2-SHA256', iter: session.iter, salt: toB64(session.salt), iv: toB64(iv), data: toB64(data) };
}

async function open(blob, passphrase) {
  checkBlob(blob);
  let salt;
  try { salt = fromB64(blob.salt); } catch { throw new VaultError('damaged', 'That save file is damaged.'); }
  const key = await deriveKey(passphrase, salt, blob.iter);
  let plain;
  try {
    plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromB64(blob.iv), additionalData: AAD }, key, fromB64(blob.data));
  } catch {
    throw new VaultError('wrong', 'That passphrase doesn’t match.');
  }
  let payload;
  try { payload = JSON.parse(dec.decode(plain)); } catch { throw new VaultError('damaged', 'That save file is damaged.'); }
  if (!payload || typeof payload !== 'object' || !payload.state || typeof payload.state !== 'object') {
    throw new VaultError('damaged', 'That save file is damaged.');
  }
  return { session: { key, salt, iter: blob.iter }, payload };
}

function persist(blob) {
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(blob));
    vault.storageOk = true;
    return true;
  } catch {
    vault.storageOk = false;     // private window, full, or blocked: the person is told to download a backup instead
    return false;
  }
}

function need() {
  if (!cryptoAvailable()) throw new VaultError('unavailable', 'This browser can’t lock files here. Open the site over https, or try another browser.');
}

// ---------------------------------------------------------------- the public calls

/** Makes a new saved copy locked with this passphrase, and leaves it unlocked. */
export async function createVault(passphrase, payload) {
  need();
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const session = { key: await deriveKey(passphrase, salt, ITERATIONS), salt, iter: ITERATIONS };
  persist(await seal(session, payload));
  vault.session = session;
}

/** Opens what is saved on this device. Throws VaultError('wrong') for a wrong passphrase. Returns { state, journal }. */
export async function unlockVault(passphrase) {
  need();
  let blob;
  try { blob = JSON.parse(localStorage.getItem(STORE_KEY)); } catch { throw new VaultError('damaged', 'The saved copy on this device is damaged.'); }
  const { session, payload } = await open(blob, passphrase);
  vault.session = session;
  return payload;
}

/** Locks and stores the latest data. Safe to call often. */
export async function saveVault(payload) {
  if (!vault.session) return false;
  return persist(await seal(vault.session, payload));
}

/** The locked file for "Download a backup". Made fresh from what is in memory, so it works even if storage is blocked. */
export async function backupText(payload) {
  if (!vault.session) throw new VaultError('unavailable', 'Unlock first.');
  return JSON.stringify(await seal(vault.session, payload), null, 2);
}

/** Opens a backup file with its passphrase and makes it the saved copy on this device. Returns the payload. */
export async function restoreBackup(text, passphrase) {
  need();
  if (typeof text !== 'string' || text.length > MAX_BLOB_CHARS) throw new VaultError('damaged', 'That isn’t a Quietly save file, or it’s damaged.');
  let blob;
  try { blob = JSON.parse(text); } catch { throw new VaultError('damaged', 'That isn’t a Quietly save file, or it’s damaged.'); }
  const { session, payload } = await open(blob, passphrase);
  persist(blob);
  vault.session = session;
  return payload;
}

/** Forget the key. What is saved stays saved, but nobody can read it without the passphrase. */
export function lockVault() {
  vault.session = null;
}

/** Remove the saved copy from this device for good. */
export function eraseVault() {
  vault.session = null;
  try { localStorage.removeItem(STORE_KEY); } catch { /* nothing to remove */ }
}
