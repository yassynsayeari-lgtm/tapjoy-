// FCM (HTTP v1) sender. Uses the same service account as the rest of the API. Data-only messages; the Android app shows them.
import { accessToken, serviceAccount, queryEq, commit, del, docName } from './fb.js';

export async function tokensFor(env, field, value) {
  const rows = await queryEq(env, 'pushTokens', field, value, 500);
  return rows.map((r) => ({ id: r.id, token: r.data.token })).filter((r) => typeof r.token === 'string' && r.token);
}

export async function sendPush(env, tokens, title, body) {
  if (!tokens.length) return { sent: 0, failed: 0 };
  const pid = serviceAccount(env).project_id, at = await accessToken(env);
  let sent = 0, failed = 0; const dead = [];
  const t = String(title || 'YASJOY').slice(0, 80), b = String(body || '').slice(0, 300);
  await Promise.all(tokens.map(async ({ id, token }) => {
    try {
      const r = await fetch(`https://fcm.googleapis.com/v1/projects/${pid}/messages:send`, {
        method: 'POST', headers: { authorization: 'Bearer ' + at, 'content-type': 'application/json' },
        body: JSON.stringify({ message: { token, data: { title: t, body: b }, android: { priority: 'HIGH' } } }),
      });
      if (r.ok) sent++;
      else { failed++; const j = await r.json().catch(() => ({})); const st = j.error && j.error.status; if (st === 'NOT_FOUND' || st === 'UNREGISTERED' || st === 'INVALID_ARGUMENT') dead.push(id); }
    } catch { failed++; }
  }));
  if (dead.length) { try { await commit(env, dead.map((id) => del(env, 'pushTokens/' + id))); } catch {} }
  return { sent, failed };
}
