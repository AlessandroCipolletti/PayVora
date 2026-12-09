# Private plans and contracts

A plan or add-on with `visibility: 'private'` is omitted from `listPublicPlans` and the public HTTP catalog. Checkout still accepts its id when the host sends it.

`admin.createCustomContract` stores a negotiated price and credit grant for one account. `assignManualPlan` grants credits until `expiresAt` without a Stripe subscription. `updateManualPlanExpiry` changes that date. `expireDueManualPlans` ends grants that have passed it.

`admin.blockAccount` stops spending and can cancel the subscription. `unblockAccount` clears the block. A blocked account throws `ACCOUNT_BLOCKED`.
