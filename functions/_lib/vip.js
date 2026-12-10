// Shared helpers for the VIP (third app) endpoints.
import { getDoc, getDocMeta, queryEq, commit, write, HttpError, timingSafeEqual, sha256Hex } from './fb.js';

export const NUM_RE = /^\d{6,12}$/;
// 1 USD = 1000 points, always shown with 2 decimals (truncated to whole cents), e.g. 12500 -> $12.50
export const usd = (points) => {
  const cents = Math.floor(Math.max(0, Math.floor(Number(points) || 0)) / 10);
  return '$' + (cents / 100).toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
};
export const rid = () => crypto.randomUUID().replace(/-/g, '').slice(0, 20);
export const cleanNumber = (v) => {
  const n = String(v == null ? '' : v).trim();
  if (!NUM_RE.test(n)) throw new HttpError(400, 'Invalid number');
  return n;
};
// Login: lenient (also accepts the older 4-8 digit PINs). Creation: cleanNewPassword (6-32 characters).
export const cleanPin = (v) => {
  const p = String(v == null ? '' : v);
  if (p.length < 4 || p.length > 64) throw new HttpError(400, 'Enter your password');
  return p;
};
// The fixed 6-digit PIN issued by the admin together with the account number.
export const PIN6_RE = /^\d{6}$/;
export const cleanPin6 = (v) => {
  const p = String(v == null ? '' : v).trim();
  if (!PIN6_RE.test(p)) throw new HttpError(400, 'Enter the 6-digit PIN');
  return p;
};
export const cleanNewPassword = (v) => {
  const p = String(v == null ? '' : v);
  if (p.length < 6 || p.length > 32) throw new HttpError(400, 'Password must be 6 to 32 characters');
  return p;
};
export const cleanText = (v, min, max, what) => {
  const t = String(v == null ? '' : v).replace(/[\u0000-\u001f<>]/g, '').replace(/\s+/g, ' ').trim();
  if (t.length < min) throw new HttpError(400, `Please enter ${what}`);
  if (t.length > max) throw new HttpError(400, `${what} is too long`);
  return t;
};
export async function vipSettings(env) {
  const s = (await getDoc(env, 'settings/acct')) || {};
  return { enabled: s.enabled !== false };
}
/** YAS SHOP link controls (settings/shopLink): the admin decides visibility and the minimum transfer. */
export const SHOP_MIN_FLOOR = 1000; // whole dollars only: 1,000 points = $1, no cents
export async function shopSettings(env) {
  const s = (await getDoc(env, 'settings/shopLink')) || {};
  let min = Math.floor(Number(s.minPoints) || 0);
  if (min < SHOP_MIN_FLOOR) min = SHOP_MIN_FLOOR;
  min = Math.ceil(min / 1000) * 1000;
  return { enabled: s.enabled !== false, minOn: s.minOn === true, minPoints: s.minOn === true ? min : SHOP_MIN_FLOOR };
}
export const tsMs = (v) => (v ? Date.parse(v) || 0 : 0);
export const byNewest = (a, b) => tsMs(b.createdAt) - tsMs(a.createdAt);
// Firestore commit conflicts (document changed between read and write) are retried by callers.
export const isConflict = (r) => r.status === 409 || r.status === 404 || (r.body && r.body.error && ['ABORTED', 'FAILED_PRECONDITION', 'NOT_FOUND'].includes(r.body.error.status));

export const SUSPENDED = 'This account is suspended by the admin';
/** null when the account is usable, otherwise {reason, until(ms, 0 = until the admin lifts it)} */
export function suspension(acc, now = Date.now()) {
  if (acc.enabled === false) return { reason: String(acc.banReason || ''), until: 0 };
  const until = Number(acc.bannedUntil) || 0;
  if (acc.banned === true && (!until || now < until)) return { reason: String(acc.banReason || ''), until };
  return null;
}
export const suspendedError = (s) => new HttpError(403, SUSPENDED, { suspended: true, reason: s.reason, until: s.until });

export const hashPin = (salt, pin) => sha256Hex(`${salt}:${pin}`);
export async function accountByUid(env, uid) {
  const r = await queryEq(env, 'vipAccounts', 'googleUid', uid, 2);
  return r.length ? { number: r[0].id, acc: r[0].data } : null;
}
const MAX_FAILS = 5, LOCK_MS = 15 * 60 * 1000;
/** Verifies the PIN of a loaded account (with lock-out after 5 wrong attempts). */
export async function checkPin(env, number, acc, pin, numberOk = true) {
  const now = Date.now();
  if (Number(acc.pinLockedUntil) > now) throw new HttpError(429, `Too many wrong attempts. Try again in ${Math.ceil((acc.pinLockedUntil - now) / 60000)} min`);
  if (!acc.pinHash || !acc.pinSalt) throw new HttpError(409, 'This account needs to be recovered first', { recover: true });
  const pinOk = timingSafeEqual(acc.pinHash, await hashPin(acc.pinSalt, pin));
  if (pinOk && numberOk) {
    if (Number(acc.pinFails) > 0) await commit(env, [write(env, `vipAccounts/${number}`, { set: [[['pinFails'], 0]], exists: true })]);
    return;
  }
  const fails = (Number(acc.pinFails) || 0) + 1;
  await commit(env, [write(env, `vipAccounts/${number}`, { set: [[['pinFails'], fails >= MAX_FAILS ? 0 : fails], [['pinLockedUntil'], fails >= MAX_FAILS ? now + LOCK_MS : 0]], exists: true })]);
  throw new HttpError(401, fails >= MAX_FAILS ? 'Too many wrong attempts. Locked for 15 minutes' : 'Wrong number or password');
}

/** PIN verification for money-moving VIP actions. Supports existing admin-issued plaintext PINs
 * and the salted hash format. Five failed attempts lock the account for 15 minutes. */
export async function verifyVipPin(env, number, suppliedPin) {
  const pin = cleanPin6(suppliedPin);
  const meta = await getDocMeta(env, 'vipAccounts/' + number);
  if (!meta) throw new HttpError(404, 'VIP account not found');
  const acc = meta.data || {};
  const now = Date.now();
  const lockedUntil = Number(acc.pinLockedUntil) || 0;
  if (lockedUntil > now) {
    throw new HttpError(429, 'Too many wrong PIN attempts. Try again in ' + Math.ceil((lockedUntil - now) / 60000) + ' minutes');
  }
  let ok = false;
  if (acc.pinHash && acc.pinSalt) {
    ok = timingSafeEqual(acc.pinHash, await hashPin(acc.pinSalt, pin));
  } else if (typeof acc.pin === 'string' && acc.pin.length > 0) {
    // Backward compatibility for existing VIP accounts and the current admin PIN reset workflow.
    ok = timingSafeEqual(acc.pin, pin);
  } else {
    throw new HttpError(409, 'VIP PIN is not configured. Ask the admin to issue a new PIN.');
  }
  if (ok) {
    // Migrate older plain-text PINs on their next successful sensitive action.
    // Existing users keep the same PIN; only its storage format changes.
    const set = [[['pinFails'], 0], [['pinLockedUntil'], 0]];
    if (!acc.pinHash || !acc.pinSalt) {
      const salt = Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
      set.push([['pinHash'], await hashPin(salt, pin)], [['pinSalt'], salt], [['pin'], null]);
    }
    if ((Number(acc.pinFails) || 0) > 0 || lockedUntil || !acc.pinHash || !acc.pinSalt) {
      const r = await commit(env, [write(env, 'vipAccounts/' + number, {
        set, exists: true, updateTime: meta.updateTime,
      })]);
      if (!r.ok) throw new HttpError(409, 'VIP account changed. Please retry.');
    }
    return true;
  }
  const fails = (Number(acc.pinFails) || 0) + 1;
  const r = await commit(env, [write(env, 'vipAccounts/' + number, {
    set: [[['pinFails'], fails >= MAX_FAILS ? 0 : fails],
      [['pinLockedUntil'], fails >= MAX_FAILS ? now + LOCK_MS : 0]],
    exists: true, updateTime: meta.updateTime,
  })]);
  if (!r.ok) throw new HttpError(409, 'VIP account changed. Please retry.');
  throw new HttpError(401, fails >= MAX_FAILS ? 'Too many wrong PIN attempts. Locked for 15 minutes' : 'Wrong VIP PIN');
}

export { getDocMeta };

/* ---- categories (wallet types) managed by the admin in vipMethods; "Personal" is built in and needs no ID ---- */
export const PERSONAL = { id: 'personal', name: 'Personal', requiresId: false, idLabel: '' };
export const NONE = { id: 'none', name: 'None', requiresId: false, idLabel: '' };
export const SHOP_METHOD = { id: 'yasshop', name: 'YAS SHOP', requiresId: true, idLabel: 'YAS SHOP account number', idType: 'digits', idMin: 8, idMax: 8 };
/** includeShop: also list YAS SHOP when the admin hid it (an existing YAS SHOP account keeps seeing its own category). */
export async function listMethods(env, includeShop = false) {
  const shopOn = includeShop || (await shopSettings(env)).enabled;
  const rows = await queryEq(env, 'vipMethods', 'kind', 'method', 200);
  const m = rows.filter((x) => x.data.enabled !== false && x.data.name)
    .map((x) => ({ id: x.id, name: String(x.data.name), requiresId: x.data.requiresId !== false, idLabel: String(x.data.idLabel || ''), idType: x.data.idType === 'digits' ? 'digits' : 'any', idMin: Math.max(1, Math.floor(Number(x.data.idMin) || 1)), idMax: Math.min(80, Math.floor(Number(x.data.idMax) || 80)), order: Number(x.data.order) || 0 }))
    .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
  return [PERSONAL, NONE, ...m.map(({ order, ...r }) => r), ...(shopOn ? [SHOP_METHOD] : [])];
}
/** Resolves the chosen category and its ID (wallet number); throws friendly errors. */
export async function pickMethod(env, methodId, walletNumber, includeShop = false) {
  const id = String(methodId || '');
  const m = (await listMethods(env, includeShop)).find((x) => x.id === id);
  if (!m) throw new HttpError(400, 'Please choose a category');
  const what = 'the ' + (m.idLabel || 'ID number');
  let wn = '';
  if (m.requiresId) {
    wn = cleanText(walletNumber, m.idMin || 1, m.idMax || 80, what);
    if (m.idType === 'digits' && !/^\d+$/.test(wn)) throw new HttpError(400, 'Enter a valid ' + (m.idLabel || 'ID number') + ' (digits only)');
  }
  return { method: m, walletNumber: wn };
}
