# Multi-currency

Each plan interval, credit package, one-time offer, and plan top-up has a row per currency.

- `catalog.upsertPlanPrice`, `upsertCreditPackagePrice`, `upsertOneTimeCurrency`, `upsertPlanTopUp`
- `catalog.syncAll` creates a distinct Stripe price per row
- A charge in a currency with no row returns `CURRENCY_NOT_AVAILABLE`
- A row without `stripePriceId` returns `PRICE_NOT_FOUND` when the charge needs it
- One-time `creditsGranted` is the value on the charged currency row, not a single parent number
- Automatic top-up uses the plan primary currency
- Public plan month and year prices prefer `plan.currency`

The starter seed includes a second currency so a host can see the shape. Replace those amounts before live charges.
