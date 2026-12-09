# 0015. Credit reservations

A reservation holds integer credits until the host captures the actual cost or releases the hold.

## Decision

- `credits.reserve` deducts credits in the normal spend order and keeps the lot allocations on the reservation. The same idempotency key returns the original hold.
- `credits.capture` settles a smaller amount by restoring the difference to the originating lots, the same amount by closing the hold, or a larger amount by debiting the extra credits. The hold stays unchanged when the extra debit cannot be covered.
- `credits.release` and `credits.expireDueReservations` return every held credit. The worker and reconcile run the expiry sweep.
- Active holds count toward the account spending limit. `getBalance` reports the reserved total separately from available credits.

## Consequences

Schema 16 is required. A reservation without a time limit stays held until the host captures or releases it.
