// POST /api/acct/me   (Authorization: Bearer <Google-signed-in Firebase ID token>)
// states: register (no account for this Google user yet) | ready (account found -> full data, no password needed)
import { handler, json, HttpError, queryEq, verifyIdToken } from '../../_lib/fb.js';
import { accountByUid, suspension, suspendedError, usd, byNewest, listMethods } from '../../_lib/vip.js';
import { callShop } from '../../_lib/shop-bridge.js';

export const onRequest = handler(async ({ request, env }) => {
  if (request.method !== 'POST') throw new HttpError(405, 'Use POST');
  const { uid, email } = await verifyIdToken(env, request);
  if (!email) throw new HttpError(401, 'Please sign in with Google');
  const found = await accountByUid(env, uid);
  if (!found) return json({ ok: true, state: 'register', email, methods: await listMethods(env) });
  const { number, acc } = found;
  const susp = suspension(acc);
  if (susp) throw suspendedError(susp);
  const [t, inv, methods, shopRows] = await Promise.all([queryEq(env, 'vipTransfers', 'number', number), queryEq(env, 'vipInvoices', 'number', number), listMethods(env), queryEq(env, 'shopTransfers', 'number', number, 100)]);
  let shop = { linked: false, configured: true, minPoints: 5000, transfersEnabled: true };
  if (acc.methodId === 'yas-shop') {
    try { shop = { configured: true, ...(await callShop(env, 'linkStatus', { yasjoyUid: uid, number: acc.walletNumber || '' })) }; }
    catch (e) { shop = { linked: false, configured: false, minPoints: 5000, transfersEnabled: false, error: e.message }; }
  }
  const shopTransfers = shopRows.map((x) => ({ id: x.id, number: x.data.number || number, shopVipNumber: x.data.shopVipNumber || '', points: x.data.points || 0, amount: x.data.amount || 0, status: x.data.status || 'pending', createdAt: x.data.createdAt || '' })).sort(byNewest).slice(0, 100);
  const pts = Math.floor(Number(acc.points) || 0);
  return json({
    ok: true, state: 'ready', methods, shop, shopTransfers,
    account: { number, name: acc.name || '', method: acc.method || '', methodId: acc.methodId || (methods.find((m) => m.name === acc.method) || {}).id || '', walletNumber: acc.walletNumber || '', email: acc.googleEmail || email, points: pts, usd: usd(pts), accounts: Number(acc.accounts) || 0 },
    transfers: t.map((x) => x.data).sort(byNewest).slice(0, 100).map((x) => ({ points: x.points, usd: usd(x.points), from: x.publicId || '', createdAt: x.createdAt || '' })),
    invoices: inv.map((x) => x.data).sort(byNewest).slice(0, 100).map((x) => ({ invoiceNo: x.invoiceNo || '', points: x.points, usd: usd(x.points), reference: x.reference || '', method: x.method || '', walletNumber: x.walletNumber || '', createdAt: x.createdAt || '' })),
  });
});
