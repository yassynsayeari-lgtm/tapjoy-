// POST /api/shop/link-code
// Called by a signed-in YAS SHOP customer. The short-lived code is entered in the VIP app.
import { rateLimit, tooMany, handler, json, HttpError, commit, write, getDocMeta, queryEq } from '../../_lib/fb.js';
import { verifyShopIdToken, getShopUser } from '../../_lib/shop.js';

const newCode = () => {
  const a = new Uint32Array(2);
  crypto.getRandomValues(a);
  return String(10000000 + ((a[0] * 100000 + a[1]) % 90000000)).slice(0, 8);
};

export const onRequest = handler(async ({ request, env }) => {
  if (request.method !== 'POST') throw new HttpError(405, 'Use POST');
  const { uid, email } = await verifyShopIdToken(env, request);
  if (!email) throw new HttpError(401, 'A verified YAS SHOP account is required');
  if (!rateLimit('lnk:' + uid, 6, 60000)) throw tooMany();
  const user = await getShopUser(env, uid);
  if (!user) throw new HttpError(404, 'YAS SHOP profile is not ready. Sign in again.');
  if (user.data.sus === true || user.data.disabled === true) throw new HttpError(403, 'YAS SHOP account is suspended');

  const linked = await queryEq(env, 'vipAccounts', 'shopUid', uid, 5);
  if (linked.length) throw new HttpError(409, 'This YAS SHOP account is already linked to a VIP account');

  const now = Date.now();
  const oldCodes = await queryEq(env, 'shopLinkCodes', 'shopUid', uid, 30);
  const active = oldCodes.find((x) => x.data.used !== true && Number(x.data.expiresAt) > now);
  if (active) return json({ ok: true, code: active.id, expiresAt: Number(active.data.expiresAt), expiresInSeconds: Math.max(1, Math.ceil((Number(active.data.expiresAt) - now) / 1000)) });

  for (let i = 0; i < 8; i++) {
    const code = newCode();
    if (await getDocMeta(env, 'shopLinkCodes/' + code)) continue;
    const expiresAt = Date.now() + 10 * 60 * 1000;
    const r = await commit(env, [write(env, 'shopLinkCodes/' + code, {
      set: [[['shopUid'], uid], [['shopEmail'], email], [['expiresAt'], expiresAt], [['used'], false]],
      ts: [['createdAt']], exists: false,
    })]);
    if (r.ok) return json({ ok: true, code, expiresAt, expiresInSeconds: 600 });
    if (r.status === 409) continue;
    throw new HttpError(502, 'Could not create the YAS SHOP link code');
  }
  throw new HttpError(503, 'Could not create a unique link code. Try again.');
});
