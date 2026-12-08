---
name: payvora
description: Integrate payvora for Stripe plans, credits, Checkout, or agent-payable one-time orders. Use when a host app needs payments without writing a billing system.
---

# Payvora integration

1. Read `llms.txt`, then `docs/agents/capabilities.json`. Do not claim live Stripe or live MPP unless that file says they are tested.
2. Read `docs/quickstart.md` for env, migrate, seed, and mount. Read `docs/integration-decision-tree.md` to choose Nest, Next, Node, guest, or owner billing.
3. Run `payvora inspect --json`. Note `hasFilevora` if present. Do not import Filevora from Payvora code.
4. Run `payvora init --recipe nest|next|node` and, when the user wants files, `payvora init --apply`. Configure `PAYVORA_*` only. `--apply` seeds the starter catalog.
5. Run `payvora migrate`, `payvora migrate plan`, and `payvora doctor --json`.
6. Call `createPayvora` from server code only. Mount `createPayvoraHandler` and pass `authenticate` that returns the host `accountId`, `isOwner`, and `isAdmin`.
7. For owner billing, follow `docs/recipes/owner-billing.md`. For a paid API, follow `docs/recipes/paid-api.md`. For Nest or Next, follow `skills/payvora/references/nest-next.md`.
8. Use `payvora/buyer` or `payvora buy` for the guest HTTP API. Plans and credit packages need the host account bearer. Use `payvora mcp` only for Checkout pay. Never put shared payment tokens in MCP arguments.
9. Run `payvora worker run --register <module>` for async fulfillment. Without `--register` the worker does not claim jobs.
10. Report human steps that remain: Stripe account, webhook endpoint, replacing starter amounts, and `PAYVORA_LIVE_AUTHORIZED` for production.

## References

- [Guest vs account](references/guest-vs-account.md)
- [Access token](references/access-token.md) — no expiry, returned once
- [Multi-currency](references/multi-currency.md)
- [Nest and Next](references/nest-next.md)
- [Stop conditions](references/stop-conditions.md)

Unpaid guest orders can be canceled. A processing payment cannot. Do not put secrets in client bundles, MCP arguments, or git.
