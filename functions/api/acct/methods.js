// GET /api/acct/methods   (public)   -> the categories the admin created (+ the built-in "Personal", which needs no ID)
import { handler, json, HttpError, clientGeo, rateLimit, tooMany } from '../../_lib/fb.js';
import { listMethods } from '../../_lib/vip.js';

let cache = { t: 0, v: null };
export const onRequest = handler(async ({ request, env }) => {
  if (request.method !== 'GET') throw new HttpError(405, 'Use GET');
  if (!rateLimit('methods:' + (clientGeo(request).ip || 'x'), 60, 60000)) throw tooMany();
  const now = Date.now();
  if (!cache.v || now - cache.t > 15000) cache = { t: now, v: await listMethods(env) };
  return json({ ok: true, methods: cache.v });
});
