# Changelog

## 0.1.0

### Reliability

PaymentIntent webhooks settle or release guest attempts. Reconcile retrieves a stale processing PaymentIntent and settles it or releases the channel when Stripe is terminal. RealStripe verifies a shared payment token before confirm. Credit updates lock the account row on Postgres and MySQL. Async jobs use a lease and fencing token. Disputes are recorded and block refunds while open. Payment logs store plan, package, one-time price, and channel ids. Migrating to schema 4 backfills those columns from existing log metadata and payment type. Schema version 4.

### Phase 1

Plans, one-time prices, credits, packages, auto top-up, Stripe sync and Checkout, webhooks, and the debit API. Tests use SQLite and a fake Stripe port.

### Phase 2

Discount codes, the Customer Portal, subscription upgrades, scheduled downgrades, and admin audit HTTP.

### Phase 3

Guest quotes, orders, Checkout fulfillment, and stale Checkout replacement.

### Phase 4

Direct shared payment tokens and Stripe MPP charge challenges on the same order, with honest discovery gates.

### Phase 5

Agent CLI (`inspect`, `init`, `doctor`, `config validate`, `discovery export`, `test --scenario`, `buy`, `mcp`), buyer helpers, stdio MCP, recipes, OpenAPI and JSON schemas, and publish notes for maintainers. Live Stripe network behavior is not claimed. Payvora does not depend on Filevora.
