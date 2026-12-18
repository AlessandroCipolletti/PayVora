# Minimal setup

Feature set: all

A third-party host can sell a plan, a credit package, and a one-time price with one process. This path uses `all` because the starter seed writes a plan, a pack, a one-time price, a top-up price, and a service. An integrating agent chooses another set from [Features](../features.md) before the first migrate and does not copy `PAYVORA_FEATURES=all` from this page.

1. For this full-surface demo, set `PAYVORA_FEATURES=all`, plus `PAYVORA_DATABASE_URL`, `PAYVORA_STRIPE_SECRET_KEY`, `PAYVORA_STRIPE_WEBHOOK_SECRET`, and `PAYVORA_STRIPE_MODE`. A smaller host sets the preset from [Features](../features.md) instead. Use `fake` until a human turns on live mode. Show the tables and routes from `payvora features list --json` before migrating.
2. `payvora migrate`.
3. `payvora catalog seed --starter`, or `payvora init --preset <name> --apply`, which seeds when it writes files. Replace the placeholder amounts before live charges.
4. Mount `createPayvoraHandler`. On Express, mount `expressMiddleware` from `payvora/http` before `express.json()`. The host `authenticate` callback returns `accountId`, `isOwner`, and `isAdmin`. Keep the Stripe webhook body raw.
5. Point Stripe at `POST /internal/webhooks/stripe`.

Humans open Checkout from `POST /v1/checkout/subscription`, `POST /v1/checkout/credit-package` (after a plan is active), or a guest order for a one-time price. Agents read `GET /llms.txt` and `GET /v1/plans`. MCP stays on Checkout and does not take payment credentials.

`payvora doctor --json` should pass before traffic. `payvora worker run --register ./payvora.services.js` drains async fulfillment after that module calls `registerService`. `payvora reconcile --apply` settles stale payments and due downgrades.

See [Host integration](../agents/host-integration.md), [Webhooks](webhooks.md), and [Existing application](existing-application.md).
