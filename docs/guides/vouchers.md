# Vouchers

`admin.vouchers.createBatch` creates one shared code or up to 1,000 personal codes. Each redemption grants a promo credit lot to the account. `vouchers.redeem` is idempotent per account and batch.

`disableBatch`, `disableCode`, `extendExpiry`, `topUpBatch`, `revokeBatch`, and `revokeCode` manage a batch after it is issued. `vouchers.expireDue` ends grants whose batch expiry has passed. A revoked or expired code throws `VOUCHER_REVOKED` or `VOUCHER_EXPIRED`. A code with no redemptions left throws `VOUCHER_EXHAUSTED`.

Payvora records `voucher.created`, `voucher.redeemed`, `voucher.expired`, `voucher.revoked`, and `voucher.batch_threshold_crossed`. It does not email the codes. The host sends them.
