import { HttpError, hmacSha256Hex } from './fb.js';

/** Signs the exact request body; the secret is stored only in Cloudflare secrets. */
export async function callShop(env, action, data = {}) {
  const url = String(env.YAS_SHOP_BRIDGE_URL || '').trim();
  const secret = String(env.YAS_SHOP_BRIDGE_SECRET || '');
  if (!url || !secret || secret.length < 32) throw new HttpError(503, 'YAS SHOP bridge is not configured');
  const body = JSON.stringify({ action, ...data });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = await hmacSha256Hex(secret, timestamp + '.' + body);
  let response;
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-yasjoy-timestamp': timestamp,
        'x-yasjoy-signature': signature,
      },
      body,
    });
  } catch {
    throw new HttpError(502, 'تعذّر الاتصال بخادم YAS SHOP؛ لم يتم تأكيد التحويل. أعد المحاولة لاحقاً.');
  }
  const result = await response.json().catch(() => ({}));
  if (!response.ok || result.ok === false) {
    const status = response.status >= 500 ? 502 : response.status;
    throw new HttpError(status, result.error || 'رفض خادم YAS SHOP الطلب');
  }
  return result;
}
