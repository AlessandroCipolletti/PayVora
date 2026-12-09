# 0014. Credit voucher batches

Voucher batches stay opt-in. An app that never calls `admin.vouchers.createBatch` does not create voucher rows.

## Decision

- A batch is one shared code with a redemption cap, or up to 1,000 generated single-use personal codes. A personal code can be locked to a recipient hint.
- Redeeming a code grants an integer promo credit lot that expires with the batch. The same account can redeem a batch once. The grant works for a paying account and for an account with no subscription.
- Disabling a batch or code blocks new redemptions. Extending the expiry updates active lots. A top-up raises the batch amount and can add the same number of credits to active grants.
- Revoking claws back unspent credits on the promo lot and writes a `voucher_revoked` ledger row. Spent credits stay spent. `vouchers.expireDue` ends grants after `expires_at`, writes `voucher_expired`, and emits `voucher.expired`.
- A batch emits `voucher.batch_threshold_crossed` once at 50%, 80%, and 100% of its redemption capacity.

## Consequences

Schema 15 is required. The host chooses `creditsAmount`. Payvora does not convert a currency budget into credits and does not send the codes.
