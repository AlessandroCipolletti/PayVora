---
name: payvora
description: Integrate payvora for Stripe plans, credits, Checkout, or agent-payable one-time orders. Use when a host app needs payments without writing a billing system.
---

# Payvora integration

1. Read `llms.txt`, then `docs/agents/capabilities.json`. Do not claim live Stripe or live MPP unless that file says they are tested.
2. Run `payvora inspect --json`. Note `hasFilevora` if present. Do not import Filevora from Payvora code.
3. Run `payvora init` and, when the user wants files, `payvora init --apply`. Configure `PAYVORA_*` only.
4. Run `payvora migrate`, `payvora migrate plan`, and `payvora doctor --json`.
5. Call `createPayvora` from server code only. Mount `createPayvoraHandler` and pass `authenticate` that returns the host `accountId`, `isOwner`, and `isAdmin`.
6. For owner billing, follow `docs/recipes/owner-billing.md`. For a paid API, follow `docs/recipes/paid-api.md`.
7. Use `payvora/buyer` or `payvora buy` for the guest HTTP API. Use `payvora mcp` only for Checkout pay. Never put shared payment tokens in MCP arguments.
8. Report human steps that remain: Stripe account, webhook endpoint, and `PAYVORA_LIVE_AUTHORIZED` for production.
9. Stop if the user wants crypto, marketplace Connect payouts, or a hosted Payvora account. Those are unsupported. Unpaid guest orders can be canceled. A processing payment cannot.

Do not put secrets in client bundles, MCP arguments, or git.
