// POST /api/acct/shop-link-start { number: "VIP-825194" }
import { handler, json, HttpError, readJson, verifyIdToken } from '../../_lib/fb.js';
import { callShop } from '../../_lib/shop-bridge.js';

export const onRequest = handler(async ({ request, env }) => {
  if (request.method !== 'POST') throw new HttpError(405, 'Use POST');
  const { uid, email } = await verifyIdToken(env, request);
  if (!email) throw new HttpError(401, 'سجّل الدخول إلى YASJOY VIP أولاً');
  const body = await readJson(request);
  const number = String(body.number || '').trim().toUpperCase();
  if (!/^VIP-\d{6}$/.test(number)) throw new HttpError(400, 'أدخل رقم YAS SHOP VIP بصيغة VIP-123456');
  const result = await callShop(env, 'startLink', { number, yasjoyUid: uid });
  return json({ ok: true, ...result });
});
