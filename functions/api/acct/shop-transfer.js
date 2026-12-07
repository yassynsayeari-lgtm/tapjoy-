// POST /api/acct/shop-transfer — reserve all points and credit the linked YAS SHOP wallet once.
import {
  handler, json, HttpError, verifyIdToken, readJson, getDocMeta, queryEq, commit, write, mustCommit,
} from '../../_lib/fb.js';
import { accountByUid, usd, rid, suspension, suspendedError } from '../../_lib/vip.js';
import { callShop } from '../../_lib/shop-bridge.js';

const transferAmount = (points) => Math.round((Math.max(0, Math.floor(Number(points) || 0)) / 1000 + Number.EPSILON) * 1000) / 1000;

async function markTransfer(env, id, status, extra = {}, accountNumber = '') {
  for (let i = 0; i < 3; i++) {
    const snap = await getDocMeta(env, `shopTransfers/${id}`);
    if (!snap) throw new HttpError(502, 'سجل التحويل غير موجود؛ لا تعِد الخصم يدوياً');
    const writes = [write(env, `shopTransfers/${id}`, {
      set: [[['status'], status], ...Object.entries(extra).map(([k, v]) => [[k], v])],
      ts: [['updatedAt']], updateTime: snap.updateTime,
    })];
    if (accountNumber) {
      const account = await getDocMeta(env, `vipAccounts/${accountNumber}`);
      if (account && account.data.shopPendingTransferId === id) {
        writes.push(write(env, `vipAccounts/${accountNumber}`, {
          set: [[['shopPendingTransferId'], '']], updateTime: account.updateTime,
        }));
      }
    }
    const result = await commit(env, writes);
    if (result.ok) return true;
    if (result.status !== 409) mustCommit(result, 'Update transfer status');
  }
  throw new HttpError(502, 'تعذّر تحديث سجل التحويل؛ يمكن استكماله بأمان بنفس رقم العملية');
}

async function refundReservation(env, transfer) {
  const accountPath = `vipAccounts/${transfer.number}`;
  const transferPath = `shopTransfers/${transfer.id}`;
  for (let i = 0; i < 3; i++) {
    const [account, ledger] = await Promise.all([
      getDocMeta(env, accountPath), getDocMeta(env, transferPath),
    ]);
    if (!account || !ledger) throw new HttpError(502, 'تعذّر التحقق من سجل الاسترداد؛ لا تعِد العملية يدوياً');
    if (ledger.data.status === 'refunded') return true;
    if (ledger.data.status !== 'pending') throw new HttpError(409, 'تغيّرت حالة التحويل؛ لم تُعَد النقاط تلقائياً');
    const result = await commit(env, [
      write(env, accountPath, {
        set: [[['shopPendingTransferId'], account.data.shopPendingTransferId === transfer.id ? '' : (account.data.shopPendingTransferId || '')]],
        inc: [[['points'], transfer.points]], updateTime: account.updateTime,
      }),
      write(env, transferPath, {
        set: [[['status'], 'refunded'], [['refundReason'], 'YAS SHOP أكد عدم إضافة الرصيد']],
        ts: [['updatedAt']], updateTime: ledger.updateTime,
      }),
    ]);
    if (result.ok) return true;
    if (result.status !== 409) mustCommit(result, 'Refund reserved VIP points');
  }
  throw new HttpError(502, 'تعذّر تأكيد إعادة النقاط؛ ستبقى العملية قيد المراجعة الآمنة');
}

export const onRequest = handler(async ({ request, env }) => {
  if (request.method !== 'POST') throw new HttpError(405, 'Use POST');
  const { uid } = await verifyIdToken(env, request);
  await readJson(request); // The client cannot select an amount, destination, or transfer ID.
  const found = await accountByUid(env, uid);
  if (!found) throw new HttpError(404, 'حساب YASJOY VIP غير موجود');
  const { number } = found;
  const source = await getDocMeta(env, `vipAccounts/${number}`);
  if (!source) throw new HttpError(404, 'حساب YASJOY VIP غير موجود');
  const acc = source.data;
  const suspended = suspension(acc);
  if (suspended) throw suspendedError(suspended);
  if (acc.methodId !== 'yas-shop') throw new HttpError(403, 'اربط حساب YAS SHOP أولاً');
  const shopVipNumber = String(acc.walletNumber || '').trim().toUpperCase();
  if (!/^VIP-\d{6}$/.test(shopVipNumber)) throw new HttpError(409, 'رقم YAS SHOP VIP غير صالح؛ أعد ربط الحساب');

  let pending = null;
  const pendingId = String(acc.shopPendingTransferId || '');
  if (/^[A-Za-z0-9_-]{12,50}$/.test(pendingId)) {
    const pendingDoc = await getDocMeta(env, `shopTransfers/${pendingId}`);
    if (pendingDoc && pendingDoc.data.uid === uid && pendingDoc.data.status === 'pending') pending = { id: pendingId, data: pendingDoc.data };
  }
  if (!pending) {
    const rows = await queryEq(env, 'shopTransfers', 'number', number, 100);
    pending = rows.filter((x) => x.data.uid === uid && x.data.status === 'pending')
      .sort((a, b) => Date.parse(b.data.createdAt || 0) - Date.parse(a.data.createdAt || 0))[0] || null;
  }

  let transfer;
  if (pending) {
    transfer = { id: pending.id, ...pending.data };
  } else {
    const status = await callShop(env, 'linkStatus', { yasjoyUid: uid, number: shopVipNumber });
    if (!status.linked || status.status !== 'active' || status.number !== shopVipNumber) {
      throw new HttpError(403, 'يجب التحقق من ملكية حساب YAS SHOP وأن تكون العضوية نشطة');
    }
    if (status.transfersEnabled === false) throw new HttpError(403, 'التحويلات متوقفة حالياً من إدارة YAS SHOP');
    const points = Math.floor(Number(acc.points) || 0);
    const minPoints = Math.max(1, Math.floor(Number(status.minPoints) || 5000));
    if (points < minPoints) throw new HttpError(400, `الحد الأدنى للتحويل هو ${minPoints.toLocaleString('en-US')} نقطة`);
    const amount = transferAmount(points);
    if (!(amount > 0)) throw new HttpError(400, 'رصيد النقاط غير صالح للتحويل');
    const id = rid();
    const result = await commit(env, [
      write(env, `vipAccounts/${number}`, {
        set: [[['points'], 0], [['shopPendingTransferId'], id]],
        updateTime: source.updateTime,
      }),
      write(env, `shopTransfers/${id}`, {
        set: [
          [['number'], number], [['uid'], uid], [['shopVipNumber'], shopVipNumber],
          [['points'], points], [['amount'], amount], [['status'], 'pending'],
          [['source'], 'YASJOY VIP'], [['rate'], 1000],
        ],
        ts: [['createdAt'], ['updatedAt']], exists: false,
      }),
    ]);
    if (!result.ok) {
      if (result.status === 409) throw new HttpError(409, 'تغيّر الرصيد للتو. حدّث الصفحة ثم أعد المحاولة');
      mustCommit(result, 'Reserve YASJOY VIP points');
    }
    transfer = { id, number, uid, shopVipNumber, points, amount, status: 'pending' };
  }

  // A retry always reuses the same transfer ID; YAS SHOP credits a given ID only once.
  let credited;
  try {
    credited = await callShop(env, 'credit', {
      transferId: transfer.id, number: transfer.shopVipNumber,
      yasjoyUid: uid, points: Number(transfer.points),
    });
  } catch (error) {
    // Only a definitive 4xx rejection (other than rate limiting) proves that no credit occurred.
    if (error instanceof HttpError && error.status >= 400 && error.status < 500 && error.status !== 429) {
      await refundReservation(env, transfer);
      throw new HttpError(error.status, error.message);
    }
    // A network/5xx error is ambiguous. Keep the reservation and retry the same ID.
    return json({
      ok: true, pending: true, transferId: transfer.id,
      points: Number(transfer.points),
      message: 'التحويل قيد المعالجة. أعد المحاولة لاحقاً؛ لن تُخصم النقاط مرة أخرى.',
    }, 202);
  }

  await markTransfer(env, transfer.id, 'completed', {
    creditedAmount: Number(credited.amount) || Number(transfer.amount) || 0,
    duplicateCredit: credited.duplicate === true,
  }, transfer.number);
  return json({
    ok: true, completed: true, transferId: transfer.id,
    points: Number(transfer.points), usd: usd(transfer.points),
    amount: Number(credited.amount) || Number(transfer.amount) || 0,
  });
});
