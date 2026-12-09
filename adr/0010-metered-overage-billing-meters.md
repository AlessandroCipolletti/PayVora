# 0010. Metered overage uses Stripe Billing Meters

Pay-as-you-go credit overage is opt-in per plan and per account. Prepaid auto top-up packs stay the default.

## Decision

- A plan chooses `none`, `auto_top_up`, or `metered`. Accounts start with overage disabled.
- A metered plan has a Billing Meter and per-currency, per-interval unit prices. Sync creates a metered recurring price bound to that meter.
- Checkout and subscription updates add that price as a second item, and set a billing threshold when the plan has one.
- When every credit lot is spent, an active opted-in account records the overflow on the ledger and sends one meter event. The identifier is the debit key. Spending limits, pause, and past-due still block the debit.
- A renewal invoice clears the local unbilled counter. A plan swap or an immediate cancel sends one negative meter event for the unbilled amount so the next cycle does not bill it again.

## Consequences

Schema 11 is required. Hosts enable overage on the account after the plan is metered. Custom per-account rates are out of scope.
