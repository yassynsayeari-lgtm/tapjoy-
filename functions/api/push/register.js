// POST /api/push/register  (Bearer <Firebase ID token>)  body: {token, app:"user"|"admin"|"vip"}
import { handler, json, HttpError, readJson, verifyIdToken, commit, write, sha256Hex, requireAdmin, DEFAULT_ADMIN_UID } from '../../_lib/fb.js';

export const onRequest = handler(async ({ request, env }) => {
  if (request.method !== 'POST') throw new HttpError(405, 'Use POST');
  const { uid } = await verifyIdToken(env, request);
  const b = await readJson(request);
  const token = String(b.token || ''), app = ['user', 'admin', 'vip'].includes(b.app) ? b.app : 'user';
  if (token.length < 20 || token.length > 4096) throw new HttpError(400, 'Bad token');
  if (app === 'admin' && uid !== ((env && env.ADMIN_UID) || DEFAULT_ADMIN_UID)) throw new HttpError(403, 'Admin only');
  const id = await sha256Hex(token);
  const r = await commit(env, [write(env, 'pushTokens/' + id, { set: [[['token'], token], [['uid'], uid], [['app'], app]], ts: [['updatedAt']] })]);
  if (!r.ok) throw new HttpError(502, 'Could not save token');
  return json({ ok: true });
});
