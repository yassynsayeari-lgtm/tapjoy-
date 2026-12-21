// POST /api/push/event  (Bearer <user ID token>)  body: {type:"withdraw"}  -> notifies the admin app(s)
import { handler, json, HttpError, readJson, verifyIdToken, getDoc, rateLimit, tooMany } from '../../_lib/fb.js';
import { tokensFor, sendPush } from '../../_lib/push.js';

export const onRequest = handler(async ({ request, env }) => {
  if (request.method !== 'POST') throw new HttpError(405, 'Use POST');
  const { uid } = await verifyIdToken(env, request);
  if (!rateLimit('pev:' + uid, 6, 60000)) throw tooMany();
  const b = await readJson(request);
  if (b.type !== 'withdraw') throw new HttpError(400, 'Unknown event');
  const u = await getDoc(env, 'users/' + uid);
  if (!u) throw new HttpError(404, 'User not found');
  const r = await sendPush(env, await tokensFor(env, 'app', 'admin'), 'طلب سحب جديد 💰', 'طلب سحب جديد من ' + (u.publicId || 'مستخدم'));
  return json({ ok: true, ...r });
});
