// POST /api/ref/apply   (Authorization: Bearer <user Firebase ID token>)   body: {"code":"<VIP Account ID>"}
// Links the signed-in user to a VIP account. From then on every point the user earns goes to that account automatically.
import { rateLimit, tooMany, handler, json, HttpError, readJson, verifyIdToken, getDocMeta, getDoc, commit, write, mustCommit } from '../../_lib/fb.js';
import { cleanNumber, suspension, isConflict } from '../../_lib/vip.js';

export const onRequest = handler(async ({ request, env }) => {
  if (request.method !== 'POST') throw new HttpError(405, 'Use POST');
  const { uid } = await verifyIdToken(env, request);
  if (!rateLimit('ref:' + uid, 12, 60000)) throw tooMany();
  const number = cleanNumber((await readJson(request)).code);
  const user = await getDocMeta(env, `users/${uid}`);
  if (!user) throw new HttpError(404, 'User not found');
  if (user.data.banned === true) throw new HttpError(403, 'This account is banned');
  if (user.data.referredBy) return json({ ok: true, linked: String(user.data.referredBy) });
  const acc = await getDoc(env, `vipAccounts/${number}`);
  if (!acc || acc.unclaimed === true || !acc.googleUid) throw new HttpError(404, 'Referral code not found');
  if (acc.googleUid === uid) throw new HttpError(400, 'You cannot use your own code');
  if (suspension(acc)) throw new HttpError(403, 'This referral code is not available');
  const r = await commit(env, [
    write(env, `users/${uid}`, { set: [[['referredBy'], number], [['referredName'], String(acc.name || '')]], ts: [['referredAt']], updateTime: user.updateTime }),
    write(env, `vipAccounts/${number}`, { inc: [[['accounts'], 1]], exists: true }),
    write(env, `vipAccounts/${number}/members/${uid}`, { set: [[['uid'], uid], [['publicId'], user.data.publicId || ''], [['referred'], true]], ts: [['lastAt']] }),
  ]);
  if (r.ok) return json({ ok: true, linked: number });
  if (isConflict(r)) throw new HttpError(409, 'Please try again');
  mustCommit(r, 'Referral');
});
