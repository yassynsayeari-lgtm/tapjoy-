// GET|POST /api/postback/<wallId>?uid=<firebase uid>&amount=<reward>&txid=<provider transaction id>&sig=<signature>
// Called by the offer-wall provider (server to server). Credits the user's balance after verifying the signature.
//
// Per wall (Firestore):  offerWalls/<id>        { name, provider, rate (points per 1 unit of provider reward), verify: 'key'|'md5'|'sha256'|'hmac' }
//                        offerWallSecrets/<id>  { secret }
// verify modes (sig sent by the provider):
//   key    : sig === secret                       (put &sig=YOUR_SECRET as a fixed value in the postback URL)
//   md5    : sig === md5(txid + '-' + secret)
//   sha256 : sig === sha256(txid + '-' + secret)
//   hmac   : sig === HMAC_SHA256(secret, uid + '|' + amount + '|' + txid)
//   lootably: sig === sha256(userID + ip + revenue + currencyReward + secret)   (send &ip= &revenue= too)
//   bitlabs : sig === HMAC_SHA1(secret, full URL without the trailing &hash=...)   (BitLabs appends &hash= itself)
//   tapjoy : sig === md5(id:snuid:currency:secret)   (Tapjoy currency callback: appends snuid, currency, id, verifier itself)
// Parameter names are flexible: uid|snuid|user_id..., amount|currency|reward|points..., txid|id|trans_id|transaction_id..., sig|verifier|hash|signature...
import { handler, text, HttpError, getDoc, getDocMeta, write, commit, isAlreadyExists, isMissing, mustCommit,
  md5Hex, sha256Hex, hmacSha256Hex, hmacSha1Hex, timingSafeEqual, isUid } from '../../_lib/fb.js';
import { runGuard } from '../../_lib/guard.js';
import { accountByUid } from '../../_lib/vip.js';

const clean = (s) => String(s || '').trim();
const MAX_POINTS = 5_000_000;

async function params(request) {
  const url = new URL(request.url), p = Object.fromEntries(url.searchParams);
  if (request.method === 'POST') {
    const ct = request.headers.get('content-type') || '';
    try {
      if (ct.includes('application/json')) Object.assign(p, await request.json());
      else if (ct.includes('application/x-www-form-urlencoded')) Object.assign(p, Object.fromEntries(new URLSearchParams(await request.text())));
    } catch (e) { /* ignore body errors */ }
  }
  return p;
}
async function log(env, wallId, result, p, request) {
  try {
    const id = result === 'bad_signature' ? `bad_${wallId}_${Math.floor(Date.now() / 60000)}` : crypto.randomUUID();
    await commit(env, [write(env, `postbackLogs/${id}`, {
      set: [[['wallId'], wallId], [['result'], result], [['uid'], clean(p.uid).slice(0, 40)], [['txid'], clean(p.txid).slice(0, 80)],
        [['amount'], clean(p.amount).slice(0, 20)], [['ip'], clean(request.headers.get('cf-connecting-ip')).slice(0, 45)]],
      ts: [['createdAt']], exists: false,
    })]);
  } catch (e) { console.error('postback log failed', e); }
}

export const onRequest = handler(async ({ request, env, params: routeParams, waitUntil }) => {
  if (request.method !== 'GET' && request.method !== 'POST') throw new HttpError(405, 'Use GET or POST');
  const wallId = clean(routeParams && routeParams.wall);
  if (!isUid(wallId)) return text('ERROR: bad wall', 400);
  const p = await params(request);
  const pick = (names) => { for (const n of names) if (p[n] !== undefined && clean(p[n]) !== '') return clean(p[n]); return ''; };
  const uid = pick(['uid', 'snuid', 'user_id', 'userid', 'userId', 'sub_id', 'subid', 'player_id', 'userID', 'external_identifier', 'externalIdentifier']),
    txid = pick(['txid', 'id', 'trans_id', 'transaction_id', 'transactionId', 'txn_id', 'tid', 'oid', 'tx', 'transactionID']),
    sig = pick(['sig', 'verifier', 'hash', 'signature', 'secure_hash', 'mac']),
    amountRaw = pick(['amount', 'currency', 'reward', 'points', 'virtual_currency', 'amount_local', 'value', 'val', 'currencyReward', 'currency_amount']);
  // optional offer details (shown in the admin «النقاط» panel when the network sends them)
  const offerId = pick(['offer_id', 'offerId', 'campaign_id', 'campaignId', 'offer_uuid', 'task_id', 'taskId', 'app_id']).slice(0, 80),
    offerName = pick(['offer_name', 'offerName', 'offer_title', 'campaign_name', 'task_name', 'app_name', 'offer', 'title', 'name']).slice(0, 120),
    offerImageRaw = pick(['offer_image', 'image_url', 'image', 'icon_url', 'icon', 'offer_icon', 'thumbnail', 'picture']),
    offerImage = /^https:\/\/[^\s]{4,300}$/i.test(offerImageRaw) ? offerImageRaw : '',
    offerTotalRaw = Number(pick(['offer_total', 'total_points', 'total_reward', 'total', 'goal', 'max_reward', 'offer_value']));
  // level of the offer (an offer = one task inside a wall; levels = its stages). Taken from the network if it sends it, otherwise counted automatically per user+offer.
  const lvRaw = Math.round(Number(pick(['level', 'offer_level', 'level_number', 'stage', 'step', 'goal_number', 'goal_index', 'event_number']))),
    lvProvided = Number.isInteger(lvRaw) && lvRaw >= 1 && lvRaw <= 1000 ? lvRaw : 0,
    lvTotalRaw = Math.round(Number(pick(['total_levels', 'levels_total', 'max_level', 'num_levels', 'last_level', 'total_stages', 'levels', 'total_goals']))),
    lvTotal = Number.isInteger(lvTotalRaw) && lvTotalRaw >= 1 && lvTotalRaw <= 1000 ? lvTotalRaw : 0,
    levelName = pick(['level_name', 'goal_name', 'event_name', 'stage_name']).slice(0, 80);
  const ipP = pick(['ip', 'user_ip']), revenue = pick(['revenue', 'payout', 'payout_usd']), status = pick(['status']);
  const logP = { uid, txid, amount: amountRaw };

  const wall = await getDoc(env, `offerWalls/${wallId}`);
  if (!wall) return text('ERROR: unknown wall', 404);
  const sec = await getDoc(env, `offerWallSecrets/${wallId}`);
  const secret = sec && typeof sec.secret === 'string' ? sec.secret : '';
  if (!secret) return text('ERROR: wall is not configured', 503);

  // ---- verify signature ----
  const mode = clean(wall.verify) || 'key';
  let expected = '';
  if (mode === 'key') expected = secret;
  else if (mode === 'md5') expected = md5Hex(txid + '-' + secret);
  else if (mode === 'sha256') expected = await sha256Hex(txid + '-' + secret);
  else if (mode === 'hmac') expected = await hmacSha256Hex(secret, uid + '|' + amountRaw + '|' + txid);
  else if (mode === 'lootably') expected = await sha256Hex(uid + ipP + revenue + amountRaw + secret);
  else if (mode === 'bitlabs') {
    const u = request.url, i = u.lastIndexOf('&hash=');
    expected = i < 0 ? '' : await hmacSha1Hex(secret, u.slice(0, i));
  }
  else if (mode === 'tapjoy') expected = md5Hex(txid + ':' + uid + ':' + amountRaw + ':' + secret);
  else return text('ERROR: wall verify mode is invalid', 503);
  const ok = sig && expected && (mode === 'key' ? timingSafeEqual(sig, expected) : timingSafeEqual(sig.toLowerCase(), expected.toLowerCase()));
  if (!ok) { await log(env, wallId, 'bad_signature', logP, request); return text('ERROR: invalid signature', 403); }

  // chargebacks / reversals (Lootably status=0, AyeT transaction ids prefixed r-) are never credited
  if (status === '0' || /^r-/i.test(txid)) return text('OK ignored');
  // ---- validate ----
  if (!isUid(uid) || !txid || txid.length > 200) { await log(env, wallId, 'bad_request', logP, request); return text('ERROR: bad request', 400); }
  const amount = Number(amountRaw);
  if (!Number.isFinite(amount)) { await log(env, wallId, 'bad_amount', logP, request); return text('ERROR: bad amount', 400); }
  const rate = Number(wall.rate) > 0 ? Number(wall.rate) : 1;
  const coins = Math.round(amount * rate);
  if (coins <= 0) return text('OK ignored');             // reversals / zero rewards are not credited
  if (!Number.isSafeInteger(coins) || coins > MAX_POINTS) { await log(env, wallId, 'amount_too_large', logP, request); return text('ERROR: amount too large', 400); }

  // ---- credit once (transaction id is the idempotency key) ----
  // users linked to a VIP account (Referral Code) never keep points: they go straight to that VIP account
  const ud = await getDoc(env, `users/${uid}`);
  let fwd = ud && /^\d{6,12}$/.test(String(ud.referredBy || '')) ? String(ud.referredBy) : '';
  if (fwd && !(await getDoc(env, `vipAccounts/${fwd}`))) fwd = '';
  // «سرعة إنجاز المستويات»: إذا أنجز المستخدم مستوى خلال N دقيقة أو أقل بعد المستوى السابق ← إخفاء طرق السحب (أو حظر) تلقائيًا. لا ينطبق على المميزين ولا المرتبطين بهم.
  const nowMs = Date.now();
  const lvKey = (offerId || offerName) ? (wallId.slice(0, 8) + '_' + (offerId || offerName).replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 60)) : '';
  const prevLv = lvKey && ud && ud.offerLevels && typeof ud.offerLevels === 'object' ? Number(ud.offerLevels[lvKey]) || 0 : 0;
  const level = lvKey ? (lvProvided || prevLv + 1) : 0;
  const lvSet = lvKey && lvProvided ? [[['offerLevels', lvKey], level]] : [], lvInc = lvKey && !lvProvided ? [[['offerLevels', lvKey], 1]] : [];
  let fast = '';
  try {
    if (!fwd && !(ud && (ud.banned === true || ud.wdAllow === true))) {
      const cfg = await getDoc(env, 'settings/wdHide'), mins = Number(cfg && cfg.lockMin), last = Number(ud && ud.lastLevelMs) || 0;
      if (cfg && cfg.lockOn === true && mins > 0 && mins <= 1440 && last > 0 && nowMs - last <= mins * 60000 && !(await accountByUid(env, uid))) fast = cfg.lockAction === 'ban' ? 'ban' : 'hide';
    }
  } catch (e) { console.error('speed check failed', e); }
  // المرتبطون بمميز: إذا أنجز مستوى خلال دقيقة (أو الحد المحدد) من المستوى السابق لا تُحوَّل نقاطه إلى حساب المميز.
  let vipSkip = false;
  try {
    if (fwd) {
      const cfg2 = await getDoc(env, 'settings/wdHide'), vm = cfg2 && cfg2.vipFastMin != null ? Number(cfg2.vipFastMin) : 1, lastV = Number(ud && ud.lastLevelMs) || 0;
      if (!(cfg2 && cfg2.vipFastOn === false) && vm > 0 && lastV > 0 && nowMs - lastV <= vm * 60000) vipSkip = true;
    }
  } catch (e) { console.error('vip speed check failed', e); }
  const fastSet = [[['lastLevelMs'], nowMs], ...(fast === 'hide' ? [[['wdHidden'], true], [['wdHiddenAt'], nowMs]] : []), ...(fast === 'ban' ? [[['banned'], true], [['banReason'], 'fast_levels'], [['wdHiddenAt'], nowMs]] : [])];
  const txDoc = `offer_${wallId}_${txid.replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 150)}`;
  const r = await commit(env, [
    write(env, `transactions/${txDoc}`, {
      set: [[['uid'], uid], [['type'], 'offer'], [['coins'], coins], [['wallId'], wallId], [['wallName'], clean(wall.name)],
        [['provider'], clean(wall.provider)], [['txid'], txid], ...(vipSkip ? [[['vipSkipped'], true]] : []), [['amount'], amount], [['rate'], rate],
        ...(level ? [[['level'], level]] : []), ...(lvTotal ? [[['offerLevelsTotal'], lvTotal]] : []), ...(levelName ? [[['levelName'], levelName]] : []), ...(offerId ? [[['offerId'], offerId]] : []), ...(offerName ? [[['offerName'], offerName]] : []), ...(offerImage ? [[['offerImage'], offerImage]] : []),
        ...(Number.isFinite(offerTotalRaw) && offerTotalRaw > 0 ? [[['offerTotal'], Math.min(MAX_POINTS, Math.round(offerTotalRaw * rate))]] : [])],
      ts: [['createdAt']], exists: false,
    }),
    ...(fwd && vipSkip
      ? [write(env, `users/${uid}`, { set: [[['lastLevelMs'], nowMs], ...lvSet], inc: [[['offerCount'], 1], ...lvInc], ts: [['lastOfferAt']], exists: true }),
         write(env, `vipAccounts/${fwd}`, { set: [[['lastSkippedMs'], nowMs]], inc: [[['skippedLevels'], 1], [['skippedPoints'], coins]], exists: true })]
      : fwd
      ? [write(env, `users/${uid}`, { set: [[['lastLevelMs'], nowMs], ...lvSet], inc: [[['offerPoints'], coins], [['offerCount'], 1], [['wallPoints', wallId], coins], [['forwardedPoints'], coins], ...lvInc], ts: [['lastOfferAt']], exists: true }),
         write(env, `vipAccounts/${fwd}`, { inc: [[['points'], coins]], ts: [['updatedAt']], exists: true }),
         write(env, `vipAccounts/${fwd}/members/${uid}`, { set: [[['uid'], uid], [['referred'], true]], inc: [[['total'], coins]], ts: [['lastAt']] }),
         write(env, `vipTransfers/fw_${txDoc}`.slice(0, 200), { set: [[['number'], fwd], [['uid'], uid], [['publicId'], 'YJ-' + uid.slice(0, 8).toUpperCase()], [['points'], coins], [['auto'], true]], ts: [['createdAt']], exists: false })]
      : [write(env, `users/${uid}`, { set: [...fastSet, ...lvSet], inc: [[['balance'], coins], [['offerPoints'], coins], [['offerCount'], 1], [['wallPoints', wallId], coins], ...lvInc], ts: [['lastOfferAt']], exists: true })]),
  ]);
  if (r.ok) {
    // فحص الحماية التلقائية بعد كل مكافأة (حتى لو المسؤول غير متصل)
    const g = runGuard(env, uid).catch(() => null);
    if (typeof waitUntil === 'function') waitUntil(g); else await g;
    return text('OK');
  }
  if (isAlreadyExists(r)) return text('OK duplicate');
  if (isMissing(r)) { await log(env, wallId, 'user_not_found', logP, request); return text('ERROR: user not found', 404); }
  mustCommit(r, 'Crediting points');
  return text('OK');
});
