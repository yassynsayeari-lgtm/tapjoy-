// POST /api/acct/me   (Authorization: Bearer <Google-signed-in Firebase ID token>)
// states: register (no account for this Google user yet) | ready (account found -> full data, no password needed)
import { handler, json, HttpError, queryEq, verifyIdToken } from '../../_lib/fb.js';
import { accountByUid, suspension, suspendedError, usd, byNewest, listMethods, shopSettings } from '../../_lib/vip.js';

export const onRequest = handler(async ({ request, env }) => {
  if (request.method !== 'POST') throw new HttpError(405, 'Use POST');
  const { uid, email } = await verifyIdToken(env, request);
  if (!email) throw new HttpError(401, 'Please sign in with Google');
  const found = await accountByUid(env, uid);
  if (!found) return json({ ok: true, state: 'register', email, methods: await listMethods(env) });
  const { number, acc } = found;
  const susp = suspension(acc);
  if (susp) throw suspendedError(susp);
  const [t, inv, methods, shopTransfers, shopCfg] = await Promise.all([queryEq(env, 'vipTransfers', 'number', number), queryEq(env, 'vipInvoices', 'number', number), listMethods(env, acc.methodId === 'yasshop'), queryEq(env, 'vipShopTransfers', 'number', number, 100), shopSettings(env)]);
  const pts = Math.floor(Number(acc.points) || 0);
  return json({
    ok: true, state: 'ready', methods, shop: { enabled: shopCfg.enabled, minPoints: shopCfg.minPoints },
    account: { number, name: acc.name || '', method: acc.method || '', methodId: acc.methodId || (methods.find((m) => m.name === acc.method) || {}).id || '', walletNumber: acc.walletNumber || '', email: acc.googleEmail || email, points: pts, usd: usd(pts), accounts: Number(acc.accounts) || 0, shopLinked: !!acc.shopUid, shopEmail: acc.shopEmail || '' },
    transfers: t.map((x) => x.data).sort(byNewest).slice(0, 100).map((x) => ({ points: x.points, usd: usd(x.points), from: x.publicId || '', createdAt: x.createdAt || '' })),
    invoices: inv.map((x) => x.data).sort(byNewest).slice(0, 100).map((x) => ({ invoiceNo: x.invoiceNo || '', points: x.points, usd: usd(x.points), reference: x.reference || '', method: x.method || '', walletNumber: x.walletNumber || '', createdAt: x.createdAt || '' })),
    shopTransfers: shopTransfers.map((x) => ({ ...x.data, transferId: x.data.transferId || x.id })).sort(byNewest).slice(0, 100).map((x) => ({ transferId: x.transferId, points: Number(x.points) || 0, amountUsd: Number(x.amountUsd) || 0, state: x.state || 'pending', createdAt: x.createdAt || '', completedAt: x.completedAt || '' })),
  });
});
