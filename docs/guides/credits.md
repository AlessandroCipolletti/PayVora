# Credits

`creditsPerPeriod` is a monthly count. Monthly checkout and each renewal add that many credits. An annual plan grants twelve times that many up front. Set `annualCreditReleaseMode` to `monthly_drip` on the plan or catalog entry to grant one month now and one month on each later calendar month. A plan change or cancellation stops that schedule. `credits.processDueDrips` and `reconcile --apply` issue the drips that are due. Drips wait while the account is paused, past due, blocked, or canceled.

When a plan sets `creditsScaleWithSeats`, those grants multiply by the seat count. Add-on credits are added at checkout and at each renewal. Raising the seat count grants only the extra credits. Lowering it does not take credits back.

`tryDebit` decreases the available balance and writes a ledger row. Credits live in lots. A debit spends rollover, then plan, promo, trial, and top-up. The same idempotency key returns the original result and does not debit twice. Insufficient balance throws `INSUFFICIENT_CREDITS`.

A plan `rolloverPolicy` decides whether unused plan credits carry into the next renewal, upgrade, downgrade, early renewal, or monthly drip. `expireDueLots` closes lots whose expiry has passed.

`accounts.setSpendingLimit` caps debits and new holds for a UTC day, week, or month. `getSpendingLimitUsage` reports what has already been used. Crossing the cap throws `SPENDING_LIMIT_REACHED`. Active reservations count toward the cap.

`credits.reserve` holds an integer amount for a job. `capture` settles the actual cost, and `release` returns the hold. A hold past its time limit is returned by `expireDueReservations`, the worker, and `reconcile --apply`. The balance reports how many credits are still reserved. Active holds count toward the spending limit.

`allowNegativeCreditBalance` stays off unless the host sets it. When it is on, a refund, lost dispute, or voucher revocation that cannot recover spent credits records the shortfall as debt. The next credit grant repays that debt before minting new credits. `blockDebitWhenInDebt` refuses debits and new holds while debt remains. `admin.forgiveCreditDebt` clears some or all of it. The balance reports `debt` and `netAvailable`.

`tryDebitWithAutoTopUp` buys the smallest whole number of top-up packs that covers the shortfall, then debits. The charge uses the plan's primary-currency top-up price. It fails with `INSUFFICIENT_CREDITS_RECOVERABLE` when top-up is off, the subscription is canceling, or the plan has no synced top-up price. It also refuses the charge while credit debt is outstanding and the debt block is on.

`credits.refund` adds credits back. It does not call Stripe. Order payment refunds use `orders.requestRefund`, which calls the Stripe refund API and cannot exceed the amount collected.

`admin.grantCredits` seeds a balance for an account that has not checked out yet.
