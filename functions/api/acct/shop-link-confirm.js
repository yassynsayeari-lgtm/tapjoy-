// POST /api/acct/shop-link-confirm { number: "VIP-825194", code: "123456" }
import { handler, json, HttpError, readJson, verifyIdToken } from '../../_lib/fb.js';
import { callShop } from '../../_lib/shop-bridge.js';

export const onRequest = handler(async ({ request, env }) => {
  if (request.method !== 'POST') throw new HttpError(405, 'Use POST');
  const { uid, email } = await verifyIdToken(env, request);
  if (!email) throw new HttpError(401, 'سجّل الدخول إلى YASJOY VIP أولاً');
  const body = await readJson(request);
  const number = String(body.number || '').trim().toUpperCase();
  const code = String(body.code || '').trim();
  if (!/^VIP-\d{6}$/.test(number)) throw new HttpError(400, 'رقم YAS SHOP VIP غير صالح');
  if (!/^\d{6}$/.test(code)) throw new HttpError(400, 'أدخل رمز التحقق المكوّن من 6 أرقام');
  const result = await callShop(env, 'confirmLink', { number, code, yasjoyUid: uid });
  return json({ ok: true, ...result });
});
