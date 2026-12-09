# 0017. Annual billing with monthly credit drips

An annual subscription can bill once per year and still release its credit allowance month by month.

## Decision

- `annualCreditReleaseMode` defaults to `upfront`. An annual plan keeps granting `creditsPerPeriod * 12` at checkout and at each renewal.
- `monthly_drip` grants one twelfth immediately, then one twelfth on each later UTC calendar month. The schedule stores twelve drips and completes on the last one.
- The plan rollover policy runs before each later drip. A paused, past-due, blocked, or inactive account keeps the unsent drip until it can receive credits again.
- Changing the plan or interval, renewing early, or canceling the subscription cancels the active schedule so a stale drip cannot fire.
- The mode is stored on the plan and on each catalog entry, and it is part of the catalog hash.

## Consequences

Schema 18 is required. Drip amounts stay whole integers. Weekly and quarterly cadences are out of scope. The worker and `reconcile --apply` issue drips that are due.
