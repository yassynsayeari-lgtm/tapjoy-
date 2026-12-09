// YAS SHOP bridge helpers for Tapjoy Cloudflare Pages Functions.
// The YAS SHOP service-account JSON must be stored as a Cloudflare secret:
// YAS_SHOP_SERVICE_ACCOUNT. Never commit that JSON to GitHub.
import { HttpError } from './fb.js';

const PROJECT_ID = 'yas-shop';
const DEFAULT_API_KEY = 'AIzaSyA2R20gt6OtC5y8J0k1O9T1jvvEdX8NVr8';
const te = new TextEncoder();
let tokenCache = { email: '', token: '', exp: 0 };

function b64u(bytes) {
  const a = new Uint8Array(bytes);
  let s = '';
  for (let i = 0; i < a.length; i++) s += String.fromCharCode(a[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const b64uStr = (s) => b64u(te.encode(s));
function pemToDer(pem) {
  const raw = String(pem).replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, '');
  const bin = atob(raw), out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out.buffer;
}
function serviceAccount(env) {
  let sa = env && env.YAS_SHOP_SERVICE_ACCOUNT;
  if (!sa) throw new HttpError(503, 'YAS_SHOP_SERVICE_ACCOUNT is not configured in Tapjoy Cloudflare');
  if (typeof sa === 'string') {
    try { sa = JSON.parse(sa); } catch { throw new HttpError(503, 'YAS_SHOP_SERVICE_ACCOUNT is not valid JSON'); }
  }
  if (!sa.client_email || !sa.private_key || sa.project_id !== PROJECT_ID) {
    throw new HttpError(503, 'YAS SHOP service account must belong to project yas-shop');
  }
  return { ...sa, private_key: String(sa.private_key).replace(/\\n/g, '\n') };
}
async function accessToken(env) {
  const sa = serviceAccount(env), now = Math.floor(Date.now() / 1000);
  if (tokenCache.email === sa.client_email && tokenCache.exp - 60 > now) return tokenCache.token;
  const header = b64uStr(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = b64uStr(JSON.stringify({
    iss: sa.client_email, sub: sa.client_email,
    aud: 'https://oauth2.googleapis.com/token',
    scope: 'https://www.googleapis.com/auth/datastore',
    iat: now, exp: now + 3600,
  }));
  const key = await crypto.subtle.importKey('pkcs8', pemToDer(sa.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign']);
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, te.encode(header + '.' + claim));
  const jwt = header + '.' + claim + '.' + b64u(signature);
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=' + encodeURIComponent('urn:ietf:params:oauth:grant-type:jwt-bearer') +
      '&assertion=' + encodeURIComponent(jwt),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) throw new HttpError(502, 'Could not authenticate to YAS SHOP Firestore');
  tokenCache = { email: sa.client_email, token: body.access_token, exp: now + (Number(body.expires_in) || 3600) };
  return tokenCache.token;
}
function decodeValue(v) {
  if (!v) return null;
  if (Object.prototype.hasOwnProperty.call(v, 'stringValue')) return v.stringValue;
  if (Object.prototype.hasOwnProperty.call(v, 'integerValue')) return Number(v.integerValue);
  if (Object.prototype.hasOwnProperty.call(v, 'doubleValue')) return v.doubleValue;
  if (Object.prototype.hasOwnProperty.call(v, 'booleanValue')) return v.booleanValue;
  if (Object.prototype.hasOwnProperty.call(v, 'timestampValue')) return v.timestampValue;
  if (Object.prototype.hasOwnProperty.call(v, 'nullValue')) return null;
  if (v.mapValue) return decodeFields(v.mapValue.fields || {});
  if (v.arrayValue) return (v.arrayValue.values || []).map(decodeValue);
  return null;
}
function decodeFields(fields) {
  return Object.fromEntries(Object.entries(fields || {}).map(([k, v]) => [k, decodeValue(v)]));
}
const stringValue = (v) => ({ stringValue: String(v) });
const integerValue = (v) => ({ integerValue: String(Math.trunc(Number(v) || 0)) });
const doubleValue = (v) => ({ doubleValue: Number(v) });
const docPath = (path) => 'projects/' + PROJECT_ID + '/databases/(default)/documents/' + path;

async function firestore(env, path, init = {}) {
  const token = await accessToken(env);
  const url = 'https://firestore.googleapis.com/v1/' + docPath(path);
  const res = await fetch(url, {
    ...init,
    headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json', ...(init.headers || {}) },
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok && res.status !== 404 && res.status !== 409) {
    const msg = body && body.error && body.error.message;
    throw new HttpError(res.status >= 500 ? 502 : res.status, 'YAS SHOP Firestore: ' + (msg || res.status));
  }
  return { status: res.status, body };
}
export async function verifyShopIdToken(env, request) {
  const m = (request.headers.get('authorization') || '').match(/^Bearer\s+(.+)$/i);
  if (!m) throw new HttpError(401, 'Sign in to YAS SHOP first');
  const key = (env && env.YAS_SHOP_API_KEY) || DEFAULT_API_KEY;
  const res = await fetch('https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=' + encodeURIComponent(key), {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ idToken: m[1] }),
  });
  const body = await res.json().catch(() => ({})), u = body.users && body.users[0];
  if (!res.ok || !u || !u.localId || u.disabled) throw new HttpError(401, 'YAS SHOP sign-in is invalid or expired');
  if (u.emailVerified !== true) throw new HttpError(403, 'Verify your YAS SHOP email before linking this account');
  return { uid: u.localId, email: u.email || '', name: u.displayName || '' };
}
export async function getShopUser(env, uid) {
  const r = await firestore(env, 'users/' + encodeURIComponent(uid));
  if (r.status === 404) return null;
  return { data: decodeFields(r.body.fields), updateTime: r.body.updateTime, name: r.body.name };
}
export async function creditShopWallet(env, { uid, transferId, vipNumber, points, amountUsd }) {
  const id = String(transferId);
  const creditPath = 'walletCredits/' + id;
  const old = await firestore(env, creditPath);
  if (old.status === 200) {
    const d = decodeFields(old.body.fields);
    if (d.uid !== uid || d.vipNumber !== vipNumber || Number(d.points) !== points ||
        Math.round(Number(d.amountUsd) * 100) !== Math.round(amountUsd * 100)) {
      throw new HttpError(409, 'Transfer ID is already used for a different credit');
    }
    const user = await getShopUser(env, uid);
    return { alreadyCredited: true, balance: Number(user && user.data.bal) || 0 };
  }

  const user = await getShopUser(env, uid);
  if (!user) throw new HttpError(404, 'YAS SHOP account was not found');
  if (user.data.sus === true || user.data.disabled === true) throw new HttpError(403, 'YAS SHOP account is suspended');
  const oldBalance = Math.round((Number(user.data.bal) || 0) * 100) / 100;
  const newBalance = Math.round((oldBalance + amountUsd) * 100) / 100;
  const creditName = docPath(creditPath);
  const res = await fetch('https://firestore.googleapis.com/v1/projects/' + PROJECT_ID +
    '/databases/(default)/documents:commit', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + await accessToken(env), 'content-type': 'application/json' },
    body: JSON.stringify({ writes: [
      {
        update: { name: user.name, fields: { bal: doubleValue(newBalance) } },
        updateMask: { fieldPaths: ['bal'] },
        currentDocument: { updateTime: user.updateTime },
      },
      {
        update: { name: creditName, fields: {
          uid: stringValue(uid), vipNumber: stringValue(vipNumber),
          points: integerValue(points), amountUsd: doubleValue(amountUsd),
          currency: stringValue('USD'), transferId: stringValue(id),
          source: stringValue('YASJOY_VIP'),
        } },
        updateTransforms: [{ fieldPath: 'createdAt', setToServerValue: 'REQUEST_TIME' }],
        currentDocument: { exists: false },
      },
    ] }),
  });
  const result = await res.json().catch(() => ({}));
  if (!res.ok) {
    // A concurrent retry may have committed the credit while this request was in flight.
    const check = await firestore(env, creditPath);
    if (check.status === 200) {
      const d = decodeFields(check.body.fields);
      if (d.uid === uid && d.vipNumber === vipNumber && Number(d.points) === points &&
          Math.round(Number(d.amountUsd) * 100) === Math.round(amountUsd * 100)) {
        const latest = await getShopUser(env, uid);
        return { alreadyCredited: true, balance: Number(latest && latest.data.bal) || 0 };
      }
    }
    if (res.status === 409 || (result.error && ['ABORTED', 'ALREADY_EXISTS', 'FAILED_PRECONDITION'].includes(result.error.status))) {
      throw new HttpError(409, 'YAS SHOP wallet changed; retry this pending transfer');
    }
    throw new HttpError(502, 'Could not credit YAS SHOP wallet');
  }
  return { alreadyCredited: false, balance: newBalance };
}

/** YAS SHOP customer number (8 digits, claimed by the customer app in userNumbers/<no>) -> the customer's account. */
export async function getShopUserByNumber(env, no) {
  const n = String(no || '').trim();
  if (!/^\d{8}$/.test(n)) return null;
  const r = await firestore(env, 'userNumbers/' + n);
  if (r.status === 404) return null;
  const uid = String((decodeFields(r.body.fields) || {}).uid || '');
  if (!uid) return null;
  const u = await getShopUser(env, uid);
  return u ? { uid, ...u } : null;
}
