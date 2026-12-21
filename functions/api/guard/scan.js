// POST /api/guard/scan  (Authorization: Bearer <ID token>) — يفحص المستخدم الحالي ويحظره تلقائيًا إن تجاوز الحد.
import { handler, json, HttpError, verifyIdToken, rateLimit, tooMany } from '../../_lib/fb.js';
import { runGuard } from '../../_lib/guard.js';

export const onRequest = handler(async ({ request, env }) => {
  if (request.method !== 'POST') throw new HttpError(405, 'Use POST');
  const { uid } = await verifyIdToken(env, request);
  if (!rateLimit('scan:' + uid, 4, 60000)) throw tooMany();
  const r = await runGuard(env, uid);
  return json({ ok: true, banned: r.banned === true });
});
