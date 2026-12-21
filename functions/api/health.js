// GET /api/health — tells the admin panel whether the Cloudflare server is set up correctly (no secrets returned).
import { handler, json, serviceAccount, accessToken, getDoc, clientGeo, rateLimit, tooMany } from '../_lib/fb.js';

let last = { t: 0, v: null };
export const onRequest = handler(async ({ request, env }) => {
  if (!rateLimit('health:' + (clientGeo(request).ip || 'x'), 30, 60000)) throw tooMany();
  if (last.v && Date.now() - last.t < 20000) return json(last.v);
  const out = { ok: true, functions: true, serviceAccount: false, firestore: false };
  try { serviceAccount(env); out.serviceAccount = true; }
  catch (e) { out.error = String((e && e.message) || e).slice(0, 200); last = { t: Date.now(), v: out }; return json(out); }
  try { await accessToken(env); await getDoc(env, 'settings/health'); out.firestore = true; }
  catch (e) { out.error = String((e && e.message) || e).slice(0, 200); }
  last = { t: Date.now(), v: out };
  return json(out);
});
