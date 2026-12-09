# 0013. Versioned immutable catalogs

Catalog versions stay opt-in. An app that only calls `catalog.upsertPlan` does not create a catalog row.

## Decision

- A draft is database-only. Publishing computes a SHA-256 hash of the priced and granted fields, then creates or reuses Stripe prices and coupons.
- Publishing a non-overlay catalog archives the previous default. Subscribers keep the catalog entry stored on their account and stamped on the Stripe subscription.
- `catalogs.resolveForAccount` checks a cohort catalog, then an active overlay, then the account's bound catalog, then the published default.
- Checkout and subscription updates copy the catalog id, entry id, and config hash into Stripe metadata. Renewals grant the credits from that entry.

## Consequences

Schema 14 is required. The host assigns cohorts and passes `cohortCatalogId`. Payvora does not split traffic or pick a winner.
