# Credits

`creditsPerPeriod` is a monthly count. Monthly checkout and each renewal add that many credits. Yearly checkout and yearly renewals add twelve times that many.

`tryDebit` decreases `creditsBalance` and writes `payvora_credit_ledger`. The same idempotency key returns the original result and does not debit twice. Insufficient balance throws `INSUFFICIENT_CREDITS`.

`tryDebitWithAutoTopUp` buys the smallest whole number of top-up packs that covers the shortfall, then debits. The charge uses the plan's primary-currency top-up price. It fails with `INSUFFICIENT_CREDITS_RECOVERABLE` when top-up is off, the subscription is canceling, or the plan has no synced top-up price.

`credits.refund` adds credits back. It does not call Stripe. Order payment refunds use `orders.requestRefund`, which calls the Stripe refund API and cannot exceed the amount collected.

`admin.grantCredits` seeds a balance for an account that has not checked out yet.
