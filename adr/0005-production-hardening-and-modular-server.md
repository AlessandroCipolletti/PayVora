# ADR 0005 — Production hardening and a modular server

Payvora stays a library the host runs. Schema 6 is additive: account email, name, and metadata, and a webhook inbox status of received, handled, or failed.

Postgres and MySQL transactions use AsyncLocalStorage so concurrent work does not share a connection. A webhook is a duplicate only after it is handled. A thrown handler marks the row failed and is safe for Stripe to retry. Signature checks accept every `v1` value so a webhook secret can rotate without dropping events. Hosts can supply their own webhook verifier and their own lock.

RealStripe reuses an active price when the amount, currency, and product match, and sends `transfer_lookup_key` otherwise. Subscription updates expand `latest_invoice`. A subscription created from an already-paid charge sets `trial_end` to the end of that period. Period end falls back to the first subscription item. A failed off-session top-up voids or deletes the invoice it created. An optional metadata tag is merged into Stripe writes that already send metadata.

An active account cannot start a second subscription Checkout. Guest orders for a synced catalog price reuse that price and do not create a customer or product per order. The public `Payvora` class stays the host API. Domain behavior lives in `server/modules`.
