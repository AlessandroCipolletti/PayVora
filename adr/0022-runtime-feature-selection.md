# 0022. Runtime feature selection

Checked on 10 December 2026.

A literal `features` value narrows the client type. That decision is [0025](0025-preset-typed-client.md). The import stays `payvora/server`.

## Decision

Selection is runtime for a plain string. The import stays `payvora/server`. A disabled method throws `FEATURE_NOT_ENABLED`. There is no second package. A literal `features` value narrows the client; that rule is [0025](0025-preset-typed-client.md).

Shared columns stay on the core tables. Disabling a feature never drops a table or deletes a row. Tax stays `stripe.tax` and is not a selectable feature. Refunds, disputes, invoice listing, customer tax IDs, and account blocks stay in core because they record money when credits are off.

## Dependency graph

Core is always on. The selectable graph is one-way:

- `catalog` and `credits` require nothing.
- `credit-reservations`, `credit-debt`, and `vouchers` require `credits`.
- `subscriptions` requires `catalog`. `subscriptions` does not require `credits`.
- `trials` requires `subscriptions`. `trials` does not require `credits`.
- `auto-top-up` and `metered-overage` require `subscriptions` and `credits`.
- `account-purchases`, `discounts`, and `guest-orders` require `catalog`.
- `agent-payments` requires `catalog` and at least one of `guest-orders` or `account-purchases`. That or-rule is not a cycle.
- `custom-contracts`, `addons`, and `seats` require `subscriptions`.
- `catalog-versions` requires `catalog` and `subscriptions`.
- `credit-drips` requires `credits` and `subscriptions`.

A positive credit grant on a plan, contract, trial, or add-on is rejected when `credits` is off. With every feature on, the grant and the balance stay what they are today.

## Activation

`credits` uses `grant-on-next-renewal`. `--grant-now` grants the current period. `catalog-versions` uses `publish-current-catalog`. With no current prices it finishes without publishing an empty catalog. `auto-top-up` and `metered-overage` use `sync-configured-prices`. Every other feature uses `none`.

## Disable

`payvora features disable <id> --plan` reports live state and does not change the database. Held reservations, outstanding credit debt, unpaid orders, active custom contracts, open trials, unexpired voucher grants, active credit drips, attached add-ons, and a seat quantity above 1 block disable. Nothing else does. There is no drop-tables command.

## Consequences

`PAYVORA_FEATURES` or `features` is required. Presets are `all`, `credits-only`, `saas`, `saas-credits`, and `paid-api`. `payvora migrate` applies one baseline per configured feature. A database at the previous global schema is adopted without rewriting rows. See [Features](../docs/features.md).
