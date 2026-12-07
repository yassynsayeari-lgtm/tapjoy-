// POST /api/acct/update   (Authorization: Bearer <Google ID token>)
// body: {"name"?, "methodId"?, "walletNumber"?}   - the signed-in Google owner changes name / category / ID number.
import { handler, json, HttpError, readJson, commit, write, mustCommit, verifyIdToken } from '../../_lib/fb.js';
import { accountByUid, cleanText, suspension, suspendedError, pickMethod } from '../../_lib/vip.js';
import { callShop } from '../../_lib/shop-bridge.js';

export const onRequest = handler(async ({ request, env }) => {
  if (request.method !== 'POST') throw new HttpError(405, 'Use POST');
  const { uid } = await verifyIdToken(env, request);
  const found = await accountByUid(env, uid);
  if (!found) throw new HttpError(404, 'No account for this Google account');
  const { number, acc } = found;
  const susp = suspension(acc); if (susp) throw suspendedError(susp);
  const b = await readJson(request);
  if (acc.methodId === 'yas-shop' && b.methodId !== undefined && b.methodId !== 'yas-shop') {
    throw new HttpError(403, 'فئة YAS SHOP ثابتة بعد الربط ولا يمكن تغييرها من التطبيق');
  }
  if (acc.methodId === 'yas-shop' && b.walletNumber !== undefined
      && String(b.walletNumber).trim().toUpperCase() !== String(acc.walletNumber || '').toUpperCase()) {
    throw new HttpError(403, 'لا يمكن تغيير رقم عضوية YAS SHOP بعد التحقق');
  }
  const set = [];
  if (b.name !== undefined && String(b.name).trim() !== '') set.push([['name'], cleanText(b.name, 2, 40, 'your name')]);
  if (b.methodId !== undefined && b.methodId !== '') {
    const { method, walletNumber } = await pickMethod(env, b.methodId, b.walletNumber);
    if (method.id === 'yas-shop') {
      const link = await callShop(env, 'linkStatus', { yasjoyUid: uid, number: walletNumber });
      if (!link.linked || link.status !== 'active' || link.number !== walletNumber) {
        throw new HttpError(403, 'تحقق من ملكية حساب YAS SHOP عبر رمز البريد الإلكتروني أولاً');
      }
    }
    set.push([['method'], method.name], [['methodId'], method.id], [['walletNumber'], walletNumber]);
  }
  if (!set.length) throw new HttpError(400, 'Nothing to change');
  mustCommit(await commit(env, [write(env, `vipAccounts/${number}`, { set, ts: [['updatedAt']], exists: true })]), 'Update');
  return json({ ok: true });
});
