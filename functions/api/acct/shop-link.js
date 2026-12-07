// POST /api/acct/shop-link
// body: { code: "8 digits", pin: "VIP PIN" }
// The YAS SHOP code is short-lived, one-time, and was issued to a Firebase-authenticated Shop user.
import { handler, json, HttpError, readJson, getDocMeta, queryEq, commit, write, verifyIdToken } from '../../_lib/fb.js';
import { accountByUid, suspension, suspendedError, cleanPin6, verifyVipPin } from '../../_lib/vip.js';

export const onRequest = handler(async ({ request, env }) => {
  if (request.method !== 'POST') throw new HttpError(405, 'Use POST');
  const { uid, email } = await verifyIdToken(env, request);
  if (!email) throw new HttpError(401, 'Sign in to the VIP app with Google first');
  const body = await readJson(request);
  const code = String(body.code || '').trim();
  if (!/^\d{8}$/.test(code)) throw new HttpError(400, 'Enter the 8-digit YAS SHOP link code');
  cleanPin6(body.pin);

  const found = await accountByUid(env, uid);
  if (!found) throw new HttpError(409, 'Create your VIP account before linking YAS SHOP');
  const { number } = found;
  const current = await getDocMeta(env, 'vipAccounts/' + number);
  if (!current) throw new HttpError(404, 'VIP account not found');
  const blocked = suspension(current.data || {});
  if (blocked) throw suspendedError(blocked);

  await verifyVipPin(env, number, body.pin);
  const codeMeta = await getDocMeta(env, 'shopLinkCodes/' + code);
  if (!codeMeta) throw new HttpError(404, 'Link code is invalid or expired');
  const c = codeMeta.data || {};
  if (c.used === true) throw new HttpError(409, 'This link code has already been used');
  if (!c.shopUid || Number(c.expiresAt) <= Date.now()) throw new HttpError(410, 'Link code expired. Generate a new code in YAS SHOP.');

  const shopUid = String(c.shopUid);
  const otherLinks = await queryEq(env, 'vipAccounts', 'shopUid', shopUid, 10);
  if (otherLinks.some((x) => x.id !== number)) throw new HttpError(409, 'This YAS SHOP account is linked to another VIP account');

  const latest = await getDocMeta(env, 'vipAccounts/' + number);
  if (!latest) throw new HttpError(404, 'VIP account not found');
  const existing = latest.data || {};
  if (existing.shopUid && existing.shopUid !== shopUid) throw new HttpError(409, 'Your VIP account is already linked to another YAS SHOP account');
  if (existing.shopUid === shopUid) return json({ ok: true, linked: true, shopEmail: existing.shopEmail || c.shopEmail || '' });

  const r = await commit(env, [
    write(env, 'vipAccounts/' + number, {
      set: [[['shopUid'], shopUid], [['shopEmail'], String(c.shopEmail || '').slice(0, 254)],
        [['shopLinkCode'], code], [['shopLinkedBy'], uid]],
      ts: [['shopLinkedAt'], ['updatedAt']], exists: true, updateTime: latest.updateTime,
    }),
    write(env, 'shopLinkCodes/' + code, {
      set: [[['used'], true], [['vipNumber'], number], [['vipUid'], uid]],
      ts: [['usedAt']], exists: true, updateTime: codeMeta.updateTime,
    }),
  ]);
  if (!r.ok) throw new HttpError(r.status === 409 ? 409 : 502, r.status === 409 ? 'The account or link code changed. Refresh and try again.' : 'Could not save the account link');
  return json({ ok: true, linked: true, shopEmail: String(c.shopEmail || '') });
});
