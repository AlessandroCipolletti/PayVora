# Typed results

Import these names from `payvora/types`. They are the TypeScript results of the server methods below. `Page<T>` is `{ items: T[]; nextCursor: string | null }`.

This page is not a capability claim. Trust `docs/agents/capabilities.json`. The public result check for several list methods still accepts JSON, so read the fields the host uses. Do not query `payvora_*` tables and cast the driver row.

```ts
import type { AuditRow, Page, PaymentRow } from 'payvora/types'
```

## Server methods

| Method | Result |
| --- | --- |
| `admin.listPayments` | `Page<PaymentRow>` |
| `admin.listAudit` | `Page<AuditRow>` |
| `discounts.list` | `DiscountRow[]` |
| `discounts.upsert` | `DiscountRow` or `null` |
| `discounts.listRedemptions` | `Page<DiscountRedemptionRow>` |
| `services.list` | `ServiceRow[]` |
| `services.get` | `ServiceRow` or `null` |
| `orders.create` | `OrderCreateResult`. `accessToken` is set on the first response only |
| `orders.get` | `OrderRow` |
| `orders.cancel`, and an already-paid `orders.payCheckout` or `orders.paySpt` | `PublicOrder` |
| `outbox.listDeadLetters` | `Page<OutboxRow>` |

`PaymentRow.metadata` is a string-keyed record or `null`. `AuditRow.payload` and `PublicOrder.result` are unknown JSON. `ServiceRow.inputSchema` is a string-keyed record. `ServiceRow.pricing` carries optional `taxBehavior` and `taxCode`. `OrderCreateResult.accessTokenReturned` is false on an idempotent replay that does not include the token again.

`orders.payCheckout`, `orders.paySpt`, and `orders.payMpp` return their own result objects. A paid MPP call includes `status: 200` and a `PublicOrder`. An open MPP call returns the challenge. HTTP `GET` of an order uses the public view, not the `OrderRow` from `orders.get`. `OrderRow` includes `accessTokenHash`. Do not send that hash to a client. The buyer token is `OrderCreateResult.accessToken`.

## Store rows

`payvora.store` is available after open. Prefer the methods above. When host code already calls the store, these reads use the same exported names:

| Store read | Result |
| --- | --- |
| `getOrder` | `OrderRow` or `null` |
| `getQuote` | `QuoteRow` or `null` |
| `listAttempts` | `AttemptRow[]` |
| `getChallenge` | `ChallengeRow` or `null` |
| `getPurchase` | `PurchaseRow` or `null` |
| `claimJob` | `JobRow` or `null` |

`PurchaseRow.kind` is a string. Guest orders use `guest_order` and `one_time_catalog`. Account checkout uses `credit_package` and `subscription`. `QuoteRow.serviceId`, `QuoteRow.accountId`, and `OrderRow.quoteId` can be null.

Account purchase pay methods still return their channel result, not `PurchaseRow`. Read the stored row with `payvora.store.getPurchase` after the call.

## What these types do not cover

Stripe HTTP responses stay on the Stripe port. Optional `pg` and `mysql2` drivers do not validate rows. `payvora/buyer` and `payvora/mcp` speak HTTP and return the decoded JSON for that call, not these row types. Domain events are `PayvoraDomainEvent` from `payvora/types`. See [Events](../reference/events.md).
