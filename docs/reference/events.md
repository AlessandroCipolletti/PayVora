# Events

Payvora does not grant credits from the browser return URL. The signed webhook is the source of payment truth. A repeated Stripe event id is stored once and does not run the handler again.

## Stripe events that are handled

| Event | Effect |
| --- | --- |
| `checkout.session.completed` | Marks the Checkout paid and grants the plan, package, one-time credits, or guest fulfillment |
| `invoice.paid` | Grants credits on a renewal or a flagged upgrade. `subscription_create` is ignored here because Checkout already granted the first period |
| `invoice.payment_failed` | Writes an audit row for the invoice |
| `customer.subscription.updated` | Updates cancel-at-period-end, status, period end, and whether auto top-up stays on |
| `customer.subscription.deleted` | Clears the plan and expires the remaining credits |
| `payment_intent.processing` | Leaves the attempt or account purchase blocking |
| `payment_intent.succeeded` | Settles a guest attempt, or an account purchase that is not Checkout, after credits are granted |
| `payment_intent.payment_failed` | Releases the channel |
| `payment_intent.canceled` | Releases the channel and marks the purchase canceled |
| `charge.dispute.*` | Records the dispute. An open dispute blocks refunds with `DISPUTE_OPEN` |

Checkout purchases settle from `checkout.session.completed`. A PaymentIntent webhook does not settle a purchase whose channel is Checkout.

`payvora reconcile --apply` retrieves a processing PaymentIntent. Succeeded settles. A terminal failure releases the channel. A still-processing intent is reported and left in place.

## Host outbox

When a guest order becomes paid, Payvora inserts one `ORDER_PAID` outbox row with `orderId` and `channel`. A failed fulfillment handler does not remove that row. A repeated webhook does not insert another.

The order access token stays valid after payment, so the result can be downloaded again. Async fulfillment stays `queued` until a process that registered the handler runs `fulfillment.runOnce` or `payvora worker run --register`.
