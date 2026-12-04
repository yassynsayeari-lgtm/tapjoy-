// POST /api/admin/notify  (Bearer <admin ID token>)  body: {title, body, target:"users"|"admins"|"vip"|"uid:<id>"}
import { handler, json, HttpError, readJson, requireAdmin, isUid } from '../../_lib/fb.js';
import { tokensFor, sendPush } from '../../_lib/push.js';

export const onRequest = handler(async ({ request, env }) => {
  if (request.method !== 'POST') throw new HttpError(405, 'Use POST');
  await requireAdmin(env, request);
  const b = await readJson(request);
  const title = String(b.title || '').trim(), body = String(b.body || '').trim(), target = String(b.target || 'users');
  if (!title && !body) throw new HttpError(400, 'Empty message');
  let tokens;
  if (target === 'users' || target === 'admins' || target === 'vip') tokens = await tokensFor(env, 'app', target === 'admins' ? 'admin' : target === 'vip' ? 'vip' : 'user');
  else if (target.startsWith('uid:') && isUid(target.slice(4))) tokens = await tokensFor(env, 'uid', target.slice(4));
  else throw new HttpError(400, 'Bad target');
  const r = await sendPush(env, tokens, title, body);
  return json({ ok: true, devices: tokens.length, ...r });
});
