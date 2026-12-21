// POST /api/acct/register   (Authorization: Bearer <Google-signed-in Firebase ID token>)
// body: {"name":"Ali","methodId":"personal|none|<category id>","walletNumber":"(not needed for Personal/None)","pin":"<6 digits chosen by the user>"}
// Creates the VIP account automatically. The Account ID is generated here; the user only chooses a 6-digit PIN.
import { rateLimit, tooMany, handler, json, HttpError, readJson, commit, write, mustCommit, verifyIdToken, isAlreadyExists, queryEq, getDoc } from '../../_lib/fb.js';
import { accountByUid, cleanPin6, cleanText, pickMethod, suspension, hashPin } from '../../_lib/vip.js';
import { shopLinkFields } from '../../_lib/vipshop.js';

const newNumber = () => {
  const a = new Uint32Array(9); crypto.getRandomValues(a);
  return String(1 + (a[0] % 9)) + Array.from(a.slice(1), (x) => x % 10).join('');
};

export const onRequest = handler(async ({ request, env }) => {
  if (request.method !== 'POST') throw new HttpError(405, 'Use POST');
  const { uid, email } = await verifyIdToken(env, request);
  if (!email) throw new HttpError(401, 'Please sign in with Google');
  if (!rateLimit('reg:' + uid, 6, 60000)) throw tooMany();
  const b = await readJson(request);
  // The PIN step was removed: Google sign-in is the only credential. A PIN is stored only if an older client still sends one.
  let pinSalt = '', pinHash = '';
  if (b.pin !== undefined && b.pin !== '') {
    const pin = cleanPin6(b.pin);
    pinSalt = Array.from(crypto.getRandomValues(new Uint8Array(16)), (x) => x.toString(16).padStart(2, '0')).join('');
    pinHash = await hashPin(pinSalt, pin);
  }
  const name = cleanText(b.name, 2, 40, 'your name');
  const { method, walletNumber } = await pickMethod(env, b.methodId, b.walletNumber);
  if (await accountByUid(env, uid)) throw new HttpError(409, 'You already have an account on this Google account.');
  const shopF = await shopLinkFields(env, method, walletNumber, '');
  const deviceId = String(b.deviceId || '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
  // a device that already holds a banned/suspended account cannot open a new one
  if (deviceId) {
    const sameDev = await queryEq(env, 'vipAccounts', 'deviceId', deviceId, 20);
    if (sameDev.some((x) => suspension(x.data) || x.data.bannedAt)) throw new HttpError(403, 'Registration is not available on this device');
  }
  // repeated ID (e.g. the same Binance/PUBG ID on two accounts). Admin rule (settings/wdHide): on/off, how many accounts, notify only or hide withdraw methods.
  if (walletNumber) {
    let rule = {};
    try { rule = (await getDoc(env, 'settings/wdHide')) || {}; } catch (e) { /* defaults */ }
    const dupOn = rule.dupOn !== false, dupMin = Math.max(2, Number(rule.dupMin) || 2), dupAct = rule.dupAction === 'hide' ? 'hide' : 'notify';
    const dups = dupOn ? (await queryEq(env, 'vipAccounts', 'walletNumber', walletNumber, 20)).filter((x) => (x.data.methodId || '') === method.id && x.data.googleUid !== uid) : [];
    if (dups.length) {
      const count = dups.length + 1;
      const act = count >= dupMin ? dupAct : 'notify';
      try {
        await commit(env, [write(env, `vipAlerts/${crypto.randomUUID()}`, { set: [[['type'], 'dup_id'], [['name'], name], [['email'], email], [['method'], method.name], [['walletNumber'], walletNumber], [['otherNumber'], dups[0].id], [['count'], count], [['action'], act], [['seen'], false]], ts: [['createdAt']], exists: false })]);
      } catch (e) { /* alert is best-effort */ }
      if (act === 'hide') {
        try {
          const nowMs = Date.now(), ws = [];
          for (const d of dups) {
            const linked = await queryEq(env, 'users', 'referredBy', d.id, 200);
            for (const u of linked) ws.push(write(env, `users/${u.id}`, { set: [[['wdHidden'], true], [['wdHiddenAt'], nowMs], [['wdReason'], 'dup_id']], exists: true }));
          }
          for (let i = 0; i < ws.length; i += 100) await commit(env, ws.slice(i, i + 100));
        } catch (e) { console.error('dup hide failed', e); }
      }
      throw new HttpError(409, 'You have repeated this ID. It is already used on another account.', { duplicate: true });
    }
  }
  for (let i = 0; i < 12; i++) {
    const number = newNumber();
    const r = await commit(env, [write(env, `vipAccounts/${number}`, {
      set: [[['name'], name], [['method'], method.name], [['methodId'], method.id], [['walletNumber'], walletNumber],
        [['googleUid'], uid], [['googleEmail'], email], [['deviceId'], deviceId], ...(pinHash ? [[['pinHash'], pinHash], [['pinSalt'], pinSalt]] : []), ...shopF.set, [['points'], 0], [['accounts'], 0],
        [['enabled'], true], [['banned'], false], [['unclaimed'], false]],
      ts: [['createdAt'], ['activatedAt']], exists: false,
    })]);
    if (r.ok) return json({ ok: true, number });
    if (!isAlreadyExists(r)) mustCommit(r, 'Register');
  }
  throw new HttpError(503, 'Could not create the account, please try again');
});
