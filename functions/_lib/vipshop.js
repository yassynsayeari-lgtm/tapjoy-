// YAS SHOP as a VIP category: the user enters their YAS SHOP customer number; it must exist or no account is created.
import { HttpError, queryEq } from './fb.js';
import { getShopUserByNumber } from './shop.js';
import { SHOP_METHOD } from './vip.js';

/** For a YAS SHOP category returns the fields to store on the VIP account; for other categories returns []. */
export async function shopLinkFields(env, method, walletNumber, selfNumber) {
  if (!method || method.id !== SHOP_METHOD.id) return { set: [], shopUid: '' };
  const u = await getShopUserByNumber(env, walletNumber);
  if (!u) throw new HttpError(400, 'This YAS SHOP account number was not found. Check the number in the YAS SHOP app.');
  if (u.data.sus === true || u.data.disabled === true) throw new HttpError(403, 'This YAS SHOP account is suspended');
  const others = await queryEq(env, 'vipAccounts', 'shopUid', u.uid, 10);
  if (others.some((x) => x.id !== selfNumber)) throw new HttpError(409, 'This YAS SHOP account is already used by another VIP account');
  return { shopUid: u.uid, set: [[['shopUid'], u.uid], [['shopEmail'], String(u.data.email || '').slice(0, 254)], [['shopNumber'], String(walletNumber)]] };
}
