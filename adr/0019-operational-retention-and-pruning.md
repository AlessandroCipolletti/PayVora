# 0019. Operational retention and pruning

Operational tables grow without bound in a long-running host database. Financial records stay append-only.

## Decision

- `maintenance.prune` deletes only terminal rows older than a retention window: handled webhook inbox rows, published outbox rows, expired challenges, and settled credit reservations.
- Pending and dead-letter outbox rows, failed or unhandled webhooks, and reservations that are still held stay.
- The credit ledger, payment logs, audit log, orders, and purchases are never pruned.
- Defaults are 30 days for the webhook inbox and published outbox, 7 days for expired challenges, and 90 days for settled reservations. Deletes run in batches.
- A dry run returns the counts and writes nothing. An apply that deletes at least one row writes one audit summary.
- The worker prunes only when `retention.autoPruneInWorker` is true. `payvora prune` and the admin route can run either mode.

## Consequences

Schema 20 is required for the pruning indexes. Retention does not archive financial history. A host that needs a longer audit of operational rows raises the day windows.
