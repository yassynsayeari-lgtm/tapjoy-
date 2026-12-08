# YASJOY VIP to YAS SHOP integration (Tapjoy)

## New routes on this branch

- `POST /api/shop/link-code` — accepts a YAS SHOP Firebase Auth ID token and issues a one-time 8-digit link code (10-minute expiry).
- `POST /api/acct/shop-link` — accepts the VIP user's Tapjoy Google ID token plus the code and VIP PIN.
- `POST /api/acct/shop-transfer` — reserves VIP points and credits the linked YAS SHOP wallet.

## Fixed conversion policy

- Source only: `vipAccounts/{number}.points`.
- Fixed rate: 1,000 points = USD 1.00.
- Minimum transfer: 10 points (USD 0.01).
- Transfers must be multiples of 10 points so that the resulting USD value has exact cent precision.
- Destination: `users/{shopUid}.bal` in the existing `yas-shop` Firestore project.
- Transfer ledger: `vipShopTransfers/{transferId}` in Tapjoy and `walletCredits/{transferId}` in YAS SHOP.

## Cloudflare configuration

In the Tapjoy Cloudflare Pages project add an encrypted secret named `YAS_SHOP_SERVICE_ACCOUNT` containing the full JSON key of a service account from the `yas-shop` Google Cloud project. Keep the existing `FIREBASE_SERVICE_ACCOUNT` for Tapjoy unchanged.

The YAS SHOP service account must have the Cloud Datastore User role (`roles/datastore.user`) on the `yas-shop` project. Never commit the service-account JSON to GitHub or expose it to the browser. Set the secret for Production and Preview before deploying.

Optional `YAS_SHOP_API_KEY` can override the public Firebase Web API key used for ID-token verification.

## Recovery behavior

The VIP points debit and pending transfer record are written in one Tapjoy Firestore commit with an update-time precondition. The YAS SHOP balance credit and wallet ledger record are written in one YAS SHOP Firestore commit with an update-time precondition and a create-only transfer document. Repeating a transfer with the same `transferId` cannot credit the wallet twice. If destination service is temporarily unavailable after points are reserved, retry the same pending transfer reference; do not create a new transfer to recover it.

## Not included in this branch yet

The current YAS SHOP order screens still have local/demo order state. This branch makes customer authentication and incoming wallet credits real, but does not enable wallet spending at checkout. A future trusted order/payment backend must create the actual order and debit the wallet in one server-side transaction before wallet checkout can be enabled.
