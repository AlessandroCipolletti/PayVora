# Metered overage

A plan can sell extra credits as a metered price. `catalog.upsertPlanOveragePrice` stores the unit amount. `catalog.syncPlan` creates the Stripe Billing Meter and the overage price when the plan is in metered mode.

Usage above the included credits is recorded as unbilled overage. The next invoice reports it. `accounts.updateSettings` can turn `overageEnabled` on for one account. The meter event uses the account's Stripe customer.

Overage stays off until the plan has a synced overage price and the account has opted in.
