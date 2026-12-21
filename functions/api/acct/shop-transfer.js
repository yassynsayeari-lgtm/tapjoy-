// POST /api/acct/shop-transfer
// body: { points: integer multiple of 10, pin: "VIP PIN", transferId: unique client-generated id }
// Fixed rate: 1,000 VIP points = USD 1.00. Funds are reserved once in Tapjoy, then credited once in YAS SHOP.
import { rateLimit, tooMany, handler, json, HttpError, readJson, getDocMeta, commit, write, verifyIdToken } from '../../_lib/fb.js';
import { accountByUid, suspension, suspendedError, usd, verifyVipPin, shopSettings } from '../../_lib/vip.js';
import { creditShopWallet, getShopUser } from '../../_lib/shop.js';

const cleanTransferId = (v) => {
  const s = String(v || '').trim();
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(s)) throw new HttpError(400, 'Invalid transfer reference');
  return s;
};
const amountFor = (points) => Math.round((points / 1000) * 100) / 100;
const sameTransfer = (t, { number, uid, shopUid, points }) =>
  t && t.number === number && t.googleUid === uid && t.shopUid === shopUid && Number(t.points) === points;

export const onRequest = handler(async ({ request, env }) => {
  if (request.method !== 'POST') throw new HttpError(405, 'Use POST');
  const { uid, email } = await verifyIdToken(env, request);
  if (!email) throw new HttpError(401, 'Sign in to the VIP app first');
  if (!rateLimit('stx:' + uid, 12, 60000)) throw tooMany();
  const body = await readJson(request);
  const transferId = cleanTransferId(body.transferId);
  const points = Number(body.points);
  if (!Number.isSafeInteger(points) || points < 1000 || points % 1000 !== 0) {
    throw new HttpError(400, 'Transfer whole dollars only: multiples of 1,000 points (1,000 points = $1). Leftover points stay in your account.');
  }
  const shopCfg = await shopSettings(env);
  const amountUsd = amountFor(points);
  const found = await accountByUid(env, uid);
  if (!found) throw new HttpError(404, 'VIP account not found');
  const number = found.number;
  const accMeta = await getDocMeta(env, 'vipAccounts/' + number);
  if (!accMeta) throw new HttpError(404, 'VIP account not found');
  const blocked = suspension(accMeta.data || {});
  if (blocked) throw suspendedError(blocked);
  const shopUid = String((accMeta.data || {}).shopUid || '');
  if (!shopUid || (accMeta.data || {}).methodId !== 'yasshop') throw new HttpError(409, 'Choose the YAS SHOP category with your YAS SHOP account number first');

  const retry = await getDocMeta(env, 'vipShopTransfers/' + transferId);
  // A retry of an already-reserved transfer must always be able to finish; only NEW transfers obey the admin switches.
  if (!retry) {
    if (!shopCfg.enabled) throw new HttpError(403, 'YAS SHOP transfers are currently unavailable');
    if (points < shopCfg.minPoints) throw new HttpError(400, 'Minimum transfer is ' + shopCfg.minPoints + ' points');
  }
  // Preflight the destination before reserving points. The account is checked again when the credit is committed.
  const shopUser = await getShopUser(env, shopUid);
  if (!shopUser) throw new HttpError(404, 'The linked YAS SHOP account was not found');
  if (shopUser.data.sus === true || shopUser.data.disabled === true) throw new HttpError(403, 'The linked YAS SHOP account is suspended');

  const path = 'vipShopTransfers/' + transferId;
  let transferMeta = await getDocMeta(env, path);
  if (transferMeta) {
    if (!sameTransfer(transferMeta.data, { number, uid, shopUid, points })) {
      throw new HttpError(409, 'Transfer reference was already used for another request');
    }
    if (transferMeta.data.state === 'completed') {
      return json({ ok: true, state: 'completed', transferId, points, amountUsd, alreadyCompleted: true });
    }
    if (transferMeta.data.state !== 'pending') throw new HttpError(409, 'This transfer cannot be retried');
  } else {
    const latest = await getDocMeta(env, 'vipAccounts/' + number);
    if (!latest) throw new HttpError(404, 'VIP account not found');
    const data = latest.data || {};
    const latestBlocked = suspension(data);
    if (latestBlocked) throw suspendedError(latestBlocked);
    if (data.shopUid !== shopUid) throw new HttpError(409, 'YAS SHOP link changed. Refresh and try again.');
    const balance = Math.floor(Number(data.points) || 0);
    if (balance < points) throw new HttpError(400, 'Not enough VIP points');
    const next = balance - points;
    const reserve = await commit(env, [
      write(env, 'vipAccounts/' + number, {
        set: [[['points'], next]], ts: [['updatedAt']], exists: true, updateTime: latest.updateTime,
      }),
      write(env, path, {
        set: [[['transferId'], transferId], [['number'], number], [['googleUid'], uid],
          [['shopUid'], shopUid], [['shopEmail'], String(data.shopEmail || '')],
          [['points'], points], [['amountUsd'], amountUsd], [['ratePointsPerUsd'], 1000],
          [['state'], 'pending']],
        ts: [['createdAt'], ['updatedAt']], exists: false,
      }),
    ]);
    if (!reserve.ok) {
      // A retry may arrive after the first request reserved the points.
      transferMeta = await getDocMeta(env, path);
      if (!transferMeta || !sameTransfer(transferMeta.data, { number, uid, shopUid, points })) {
        throw new HttpError(reserve.status === 409 ? 409 : 502, reserve.status === 409 ? 'VIP balance changed. Refresh and try again.' : 'Could not reserve VIP points');
      }
    } else {
      transferMeta = await getDocMeta(env, path);
    }
  }

  try {
    const credit = await creditShopWallet(env, { uid: shopUid, transferId, vipNumber: number, points, amountUsd });
    const latestTransfer = await getDocMeta(env, path);
    if (!latestTransfer) throw new HttpError(502, 'Transfer record is missing');
    if (latestTransfer.data.state !== 'completed') {
      const finish = await commit(env, [write(env, path, {
        set: [[['state'], 'completed'], [['walletBalanceAfter'], Number(credit.balance) || 0],
          [['destination'], 'YAS_SHOP'], [['lastError'], '']],
        ts: [['completedAt'], ['updatedAt']], exists: true, updateTime: latestTransfer.updateTime,
      })]);
      if (!finish.ok) {
        const check = await getDocMeta(env, path);
        if (!check || check.data.state !== 'completed') {
          return json({ ok: true, state: 'pending', transferId, points, amountUsd,
            message: 'Points are safely reserved. Retry this transfer to finish crediting YAS SHOP.' }, 202);
        }
      }
    }
    return json({ ok: true, state: 'completed', transferId, points, amountUsd, balance: credit.balance });
  } catch (e) {
    // Never debit again and never silently refund after an uncertain destination write.
    try {
      const current = await getDocMeta(env, path);
      if (current && current.data.state === 'pending') {
        await commit(env, [write(env, path, {
          set: [[['lastError'], String(e && e.message || 'Destination temporarily unavailable').slice(0, 180)]],
          ts: [['updatedAt']], exists: true, updateTime: current.updateTime,
        })]);
      }
    } catch (_) { /* pending record remains the recovery source */ }
    return json({ ok: true, state: 'pending', transferId, points, amountUsd,
      message: 'Points are safely reserved. The YAS SHOP credit is pending; retry the same transfer reference.' }, 202);
  }
});
