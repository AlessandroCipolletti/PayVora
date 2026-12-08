# Minimal setup

A third-party host can sell a plan, a credit package, and a one-time price with one process.

1. Set `PAYVORA_DATABASE_URL`, `PAYVORA_STRIPE_SECRET_KEY`, `PAYVORA_STRIPE_WEBHOOK_SECRET`, and `PAYVORA_STRIPE_MODE`. Use `fake` until a human turns on live mode.
2. `payvora migrate`.
3. `payvora catalog seed --starter`, or `payvora init --apply`, which seeds when it writes files. Replace the placeholder amounts before live charges.
4. Mount `createPayvoraHandler`. The host `authenticate` callback returns `accountId`, `isOwner`, and `isAdmin`. Keep the Stripe webhook body raw.
5. Point Stripe at `POST /internal/webhooks/stripe`.

Humans open Checkout from `POST /v1/checkout/subscription`, `POST /v1/checkout/credit-package` (after a plan is active), or a guest order for a one-time price. Agents read `GET /llms.txt` and `GET /v1/plans`. MCP stays on Checkout and does not take payment credentials.

`payvora doctor --json` should pass before traffic. `payvora worker run --register ./payvora.services.js` drains async fulfillment after that module calls `registerService`. `payvora reconcile --apply` settles stale payments and due downgrades.

See [Host integration](../agents/host-integration.md), [Webhooks](webhooks.md), and [Existing application](existing-application.md).
