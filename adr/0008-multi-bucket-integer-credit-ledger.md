# ADR 0008 — Multi-bucket integer credit ledger

A single balance cannot tell a host which credits expire, which were paid for as packs, and which should survive cancellation. Payvora keeps every credit as a whole-integer lot in one of five buckets: rollover, plan, promo, trial, and top-up.

A debit spends rollover first, soonest expiry first, then the plan lot, then promo and trial soonest expiry first, then top-ups. The ledger row stores the lot allocation. A refund with the original debit key puts those amounts back on the same lots. A refund without that key creates a promo lot. The account balance remains a cache of unfrozen, unexpired remaining amounts.

On renewal, upgrade, downgrade, and early renewal, leftover plan credits follow the plan rollover policy. When rollover is enabled they become a rollover lot, capped and given an expiry when the policy says so. When it is disabled they expire. The default policy carries the full remainder with no expiry, so existing balances still add up across a renewal. Cancellation expires plan and rollover lots and freezes top-ups. The next subscription unfreezes those top-ups.

Hosts can page the ledger, read the bucket breakdown, and set a UTC day, week, or month spending cap. Crossing 70, 80, 90, or 100 percent of the period allowance emits one milestone event per threshold per period. A credit pack tries the saved card in the requested currency first and returns Checkout when that charge does not complete. Automatic top-up uses the subscription currency's pack size.
