---
name: payvora
description: Integrate payvora for Stripe plans, credits, Checkout, or agent-payable one-time orders. Use when a host app needs payments without writing a billing system.
---

# Payvora integration

1. Read `docs/agents/capabilities.json`. Do not claim live Stripe or live MPP unless that file says they are tested.
2. Inspect the host for an existing database URL, framework, and auth boundary. Do not overwrite an existing billing library.
3. Add `payvora`. Configure `PAYVORA_DATABASE_URL` and Stripe test keys. Run `payvora migrate`.
4. Call `createPayvora` from server code only. Mount `createPayvoraHandler` and pass `authenticate` that returns the host `accountId` and `isOwner`.
5. Define plans with `catalog.upsertPlan` and `catalog.syncPlan`. Debit credits with an idempotency key when the host records usage.
6. For a paid API, `registerService`, then quote and create orders. Keep access tokens out of logs.
7. Run `payvora doctor --json`. Report human steps that remain: Stripe account, webhook endpoint, and `PAYVORA_LIVE_AUTHORIZED` for production.
8. Stop if the user wants crypto, marketplace Connect payouts, or a hosted Payvora account. Those are unsupported.

Do not put secrets in client bundles, MCP arguments, or git.
