// POST /api/acct/shop-link
// body: { code: "8 digits", pin: "VIP PIN" }
// The YAS SHOP code is short-lived, one-time, and was issued to a Firebase-authenticated Shop user.
import { rateLimit, tooMany, handler, json, HttpError, readJson, getDocMeta, queryEq, commit, write, verifyIdToken } from '../../_lib/fb.js';
import { accountByUid, suspension, suspendedError, cleanPin6, verifyVipPin, shopSettings } from '../../_lib/vip.js';


async function rejectBadLinkCode(env, number, message) {
  const latest = await getDocMeta(env, 'vipAccounts/' + number);
  if (!latest) throw new HttpError(404, 'VIP account not found');
  const a = latest.data || {}, now = Date.now();
  const lockedUntil = Number(a.shopLinkLockedUntil) || 0;
  if (lockedUntil > now) throw new HttpError(429, 'Too many incorrect link codes. Try again later.');
  const fails = (Number(a.shopLinkFails) || 0) + 1;
  const locked = fails >= 5;
  const r = await commit(env, [write(env, 'vipAccounts/' + number, {
    set: [[['shopLinkFails'], locked ? 0 : fails],
      [['shopLinkLockedUntil'], locked ? now + 15 * 60 * 1000 : 0]],
    exists: true, updateTime: latest.updateTime,
  })]);
  if (!r.ok) throw new HttpError(409, 'VIP account changed. Please retry.');
  throw new HttpError(locked ? 429 : 401, locked ? 'Too many incorrect link codes. Locked for 15 minutes.' : message);
}

export const onRequest = handler(async ({ request, env }) => {
  if (request.method !== 'POST') throw new HttpError(405, 'Use POST');
  const { uid, email } = await verifyIdToken(env, request);
  if (!email) throw new HttpError(401, 'Sign in to the VIP app with Google first');
  if (!rateLimit('slk:' + uid, 12, 60000)) throw tooMany();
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

  const shopCfg = await shopSettings(env);
  if (!shopCfg.enabled && !(current.data || {}).shopUid) throw new HttpError(403, 'YAS SHOP linking is currently unavailable');
  await verifyVipPin(env, number, body.pin);
  const linkState = await getDocMeta(env, 'vipAccounts/' + number);
  if (Number((linkState && linkState.data && linkState.data.shopLinkLockedUntil) || 0) > Date.now()) {
    throw new HttpError(429, 'Too many incorrect link codes. Try again later.');
  }
  const codeMeta = await getDocMeta(env, 'shopLinkCodes/' + code);
  const c = codeMeta ? (codeMeta.data || {}) : {};
  if (!codeMeta || c.used === true || !c.shopUid || Number(c.expiresAt) <= Date.now()) {
    await rejectBadLinkCode(env, number, 'Link code is invalid or expired. Generate a new code in YAS SHOP.');
  }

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
        [['shopLinkCode'], code], [['shopLinkedBy'], uid], [['shopLinkFails'], 0], [['shopLinkLockedUntil'], 0]],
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
