# ADR 0002 — Boostrad billing as the Phase 1 reference

Plan fields, credit grants, top-up packs, Checkout metadata, and webhook credit rules follow the behavior documented in the Boostrad billing notes that this SDK was extracted from: three cent amounts per plan, yearly Stripe amount = annual display × 12, credits per period × 12 on yearly invoices, and credit packs only while a subscription is renewing.

The host still owns product feature gates and paywall UI. Payvora stores a generic `accountId`, not a workspace id.

Later phases add guest orders and machine payments that the reference app does not have. Those flows share the Stripe port and do not fork a second ledger for subscription credits.
