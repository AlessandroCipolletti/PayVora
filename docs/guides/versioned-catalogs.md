# Versioned catalogs

`catalogs.createDraft` copies a catalog or starts an overlay. `upsertEntry` sets the price, credits, and rollover for one plan in that draft. `publish` freezes the draft. `deleteDraft` removes an unpublished catalog. A published catalog is not edited in place. Publish another draft to change the terms.

`catalogs.resolveForAccount` picks a cohort, an active overlay, the account's bound catalog, or the published default. `termsFor`, `metadataFor`, and `perPeriodCredits` read the bound entry. Checkout and subscription updates stamp the catalog id, entry id, and config hash on the Stripe subscription. A missing catalog throws `CATALOG_NOT_FOUND`.
