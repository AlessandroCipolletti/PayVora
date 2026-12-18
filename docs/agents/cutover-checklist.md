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

Use the same database URL the host already has. Choose the feature set in [Features](../features.md) before the first migrate. Payvora creates only `payvora_*` tables for core and that set. Pass the raw Stripe webhook body and subscribe to `checkout.session.completed`, `payment_intent.*`, `charge.dispute.*`, `charge.refunded`, plus the events for the enabled features. Leave `PAYVORA_LIVE_AUTHORIZED` off until a human approves it. On a database that already has subscribers, show `payvora features enable <id> --plan` before `--apply`. MCP pay stays Checkout-only. A guest can cancel an unpaid or failed order. The access token stays valid for later result downloads.

## Join host products to payment logs

Payvora does not list host products. The host stores `planId`, `packageId`, and `oneTimePriceId` on its own product row. `payvora_payment_logs` has `plan_id`, `package_id`, `one_time_price_id`, and `channel`. Join those columns to the host product row. `admin.listPayments` filters on the same ids. A payment log is not a host catalog.

## Boostrad readiness (library only)

This checklist does not change Boostrad. A later host project does the data migration.

- [Owner billing](../recipes/owner-billing.md) covers plans, credit packs, debit, the portal, discounts, and webhooks.
- [Nest snippet](../../examples/nestjs/host.snippet.ts) shows the mount a Nest host copies. Payvora does not ship a Nest package. Express hosts copy [examples/node-minimal/host.snippet.ts](../../examples/node-minimal/host.snippet.ts) and mount `expressMiddleware` before `express.json()`.
- `accountId` is the host billing subject, returned by `authenticate`.
- Moving existing subscribers, balances, and Stripe customer ids is host work. Payvora migrate only creates `payvora_*` tables.
- Turning Stripe Tax on for subscribers that already exist is `payvora reconcile --enable-tax-on-existing-subscriptions`. Exclusive prices can change what those customers pay. `reconcile --apply` only replaces unspecified prices.

See [Filevora coexistence](coexistence-filevora.md).
