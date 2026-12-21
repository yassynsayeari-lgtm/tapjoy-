// POST /api/push/register  (Bearer <Firebase ID token>)  body: {token, app:"user"|"admin"|"vip"}
import { handler, json, HttpError, readJson, verifyIdToken, commit, write, del, queryEq, sha256Hex, requireAdmin, DEFAULT_ADMIN_UID, rateLimit, tooMany } from '../../_lib/fb.js';

export const onRequest = handler(async ({ request, env }) => {
  if (request.method !== 'POST') throw new HttpError(405, 'Use POST');
  const { uid } = await verifyIdToken(env, request);
  if (!rateLimit('preg:' + uid, 10, 60000)) throw tooMany();
  const b = await readJson(request);
  const token = String(b.token || ''), app = ['user', 'admin', 'vip'].includes(b.app) ? b.app : 'user';
  if (token.length < 20 || token.length > 4096) throw new HttpError(400, 'Bad token');
  if (app === 'admin' && uid !== ((env && env.ADMIN_UID) || DEFAULT_ADMIN_UID)) throw new HttpError(403, 'Admin only');
  const id = await sha256Hex(token);
  const r = await commit(env, [write(env, 'pushTokens/' + id, { set: [[['token'], token], [['uid'], uid], [['app'], app]], ts: [['updatedAt']] })]);
  if (!r.ok) throw new HttpError(502, 'Could not save token');
  // keep at most 12 devices per login: the oldest tokens go first (old ones pile up after reinstalls)
  try {
    const mine = (await queryEq(env, 'pushTokens', 'uid', uid, 60)).sort((a, b2) => (Date.parse(b2.data.updatedAt) || 0) - (Date.parse(a.data.updatedAt) || 0));
    const extra = mine.filter((x) => x.id !== id).slice(11);
    if (extra.length) await commit(env, extra.map((x) => del(env, 'pushTokens/' + x.id)));
  } catch (e) { /* cleanup is best-effort */ }
  return json({ ok: true });
});
