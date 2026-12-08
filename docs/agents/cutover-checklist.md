# Host cutover checklist

This repository does not edit Boostrad, Paddle, or any other host. A later project depends on `payvora` and keeps product UI in the host.

| Host concept | Payvora |
| --- | --- |
| Billing plans and prices | `catalog` |
| Credits, packages, auto top-up, debit | `credits` |
| Stripe Checkout and webhooks | `checkout`, `webhooks` |
| Discounts, portal, plan changes | `discounts`, `portal`, `subscriptions` |
| Guest one-time purchase | `quotes`, `orders` |
| Signed-in user | host `accountId` via `authenticate` |
| Paywall and feature gates | host |

Use the same database URL the host already has. Payvora creates only `payvora_*` tables. Pass the raw Stripe webhook body. Leave `PAYVORA_LIVE_AUTHORIZED` off until a human approves it. MCP pay stays Checkout-only. A guest can cancel an unpaid order. The access token stays valid for later result downloads.

See [owner billing](../recipes/owner-billing.md) and [Filevora coexistence](coexistence-filevora.md).
