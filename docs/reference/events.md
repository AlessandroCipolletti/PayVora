# Events

Payvora does not grant credits from the browser return URL. The signed webhook is the source of payment truth. A repeated Stripe event id is stored once and does not run the handler again.

## Stripe events that are handled

| Event | Effect |
| --- | --- |
| `checkout.session.completed` | Marks the Checkout paid and grants the plan, package, one-time credits, or guest fulfillment |
| `invoice.paid` | Grants credits on a renewal or a flagged upgrade. `subscription_create` is ignored here because Checkout already granted the first period. A send-invoice custom contract and a trial conversion are the exceptions: those first invoices activate the account |
| `customer.subscription.trial_will_end` | Emits `trial.ending_soon` for a native Stripe trial |
| `setup_intent.setup_failed` | Records a card-testing signal and cancels the SetupIntent after the failed-card cap |
| `contract.invoice_created` | A custom contract checkout URL or hosted invoice URL is ready for the host to deliver |
| `trial.started` | A native trial checkout or a card-required trial grants its credits |
| `trial.ending_soon` | Stripe reports that a native trial is about to end |
| `trial.reminder_due` | A card-required trial is inside the reminder window |
| `trial.converted` | A card-required trial becomes a subscription |
| `trial.canceled` | A card-required trial is canceled and its credits expire |
| `trial.charge_failed` | Automatic conversion gives up after a hard decline or the last retry |
| `trial.setup_failed` | Saving a trial card failed |
| `invoice.payment_failed` | Writes an audit row for the invoice |
| `customer.subscription.updated` | Updates cancel-at-period-end, status, period end, and whether auto top-up stays on |
| `customer.subscription.deleted` | Clears the plan and expires the remaining credits |
| `payment_intent.processing` | Leaves the attempt or account purchase blocking |
| `payment_intent.succeeded` | Settles a guest attempt, or an account purchase that is not Checkout, after credits are granted |
| `payment_intent.payment_failed` | Releases the channel |
| `payment_intent.canceled` | Releases the channel and marks the purchase canceled |
| `charge.refunded` | Records a full or partial refund made in Stripe and can claw back unspent credits |
| `charge.dispute.*` | Records the dispute on the order, purchase, or payment. An open dispute blocks refunds with `DISPUTE_OPEN` |

Checkout purchases settle from `checkout.session.completed`. A PaymentIntent webhook does not settle a purchase whose channel is Checkout.

`payvora reconcile --apply` retrieves a processing PaymentIntent. Succeeded settles. A terminal failure releases the channel. A still-processing intent is reported and left in place.

## Domain events

Billing changes write a typed `PayvoraDomainEvent` in the same database transaction as the mutation. `tax.charged_untaxed` and `tax.location_missing` are described in [Tax](../guides/tax.md). A rolled-back transaction leaves no row and does not call listeners. After commit, `events.on(type, handler)` and `events.on('*', handler)` run in this process. `events.off` removes a handler.

| Event | When it is written |
| --- | --- |
| `tax.charged_untaxed` | A charge or new subscription went through without tax after `charge_untaxed`, or Stripe finalized an invoice with automatic tax disabled because the location was missing |
| `tax.location_missing` | An off-session charge stopped because the customer tax location is unrecognized |
| `subscription.created` | Checkout or a machine charge activates a subscription |
| `subscription.renewed` | A renewal invoice is paid |
| `subscription.upgraded` | An upgrade invoice is paid |
| `subscription.downgrade_scheduled` | A downgrade is scheduled for period end |
| `subscription.downgraded` | A scheduled downgrade is applied |
| `subscription.canceled` | Stripe deletes the subscription |
| `subscription.cancel_scheduled` | Cancel at period end turns on |
| `subscription.cancel_reverted` | Cancel at period end turns off |
| `subscription.reactivated` | The host clears a scheduled cancel |
| `subscription.paused` | A skip-a-cycle pause is scheduled |
| `subscription.resumed` | A pause is cleared or a skipped cycle is paid |
| `subscription.seats_updated` | The seat quantity changes |
| `subscription.addon_attached` | A recurring add-on is attached |
| `subscription.addon_detached` | A recurring add-on is removed |
| `subscription.past_due` | A subscription enters past-due status |
| `subscription.recovered` | A past-due subscription returns to active |
| `invoice.paid` | A renewal or upgrade invoice is paid |
| `invoice.payment_failed` | Stripe reports a failed invoice |
| `invoice.uncollectible` | Stripe marks an invoice uncollectible |
| `credit.granted`, `credit.debited`, `credit.refunded`, `credit.expired` | The credit ledger changes |
| `credit.auto_top_up` | An automatic top-up pack is granted |
| `credit.threshold_crossed` | Usage crosses a configured percent of the period allowance |
| `credit.reserved` | Credits are held for a job |
| `credit.captured` | A hold is settled at the actual cost |
| `credit.released` | A hold is returned |
| `credit.reservation_expired` | A hold passes its time limit and is returned |
| `credit.debt_incurred` | A clawback cannot recover credits that were already spent |
| `credit.debt_repaid` | An incoming credit grant pays down credit debt |
| `credit.debt_forgiven` | An admin forgives credit debt |
| `credit.drip_issued` | A later monthly drip of an annual subscription is granted |
| `order.paid` | A guest order is paid. One row per order |
| `order.fulfilled`, `order.failed` | Fulfillment succeeds or fails |
| `payment.refunded` | An order, purchase, or external Stripe refund is recorded |
| `dispute.created` | A dispute is opened |
| `dispute.updated` | A dispute status changes |
| `dispute.closed` | A dispute is closed |
| `voucher.created` | An admin creates a voucher batch |
| `voucher.redeemed` | An account redeems a voucher code |
| `voucher.expired` | A voucher grant reaches its expiry |
| `voucher.revoked` | An admin claws back a voucher grant |
| `voucher.batch_threshold_crossed` | A batch crosses 50%, 80%, or 100% of its redemption capacity |

`subscription.created`, `subscription.renewed`, `subscription.upgraded`, `invoice.paid`, and `order.paid` include `subtotalMinor`, `discountMinor`, `taxMinor`, `totalMinor`, `taxBehavior`, and `taxStatus` (`taxed`, `untaxed`, `not_applicable`, or `unknown`). `payment.refunded` includes those fields for the refunded tax and `taxEstimated` when the tax amount is a proportional estimate.

Each threshold is emitted once for a batch. A redemption that jumps across more than one threshold emits each newly crossed value. Payvora does not send the codes. The host delivers them.

A listener that throws does not undo the billing change. The row stays pending, `attempts` increases, and `next_attempt_at` moves out by exponential backoff, capped at one hour. After `max_attempts` (8) the row becomes `dead_letter`. `outbox.processBatch({ limit, leaseMs })` claims due rows, runs listeners, and publishes or retries them. `outbox.listDeadLetters` and `outbox.replay(id)` retry one dead letter. Admin HTTP exposes `GET /v1/admin/outbox/dead-letters` and `POST /v1/admin/outbox/{id}/replay`.

`payvora worker run --register` claims one async fulfillment job and then drains a batch of outbox rows. `payvora doctor` reports pending and dead-letter counts. `payvora reconcile` reports unpublished rows and dead letters.

The order access token stays valid after payment, so the result can be downloaded again. Async fulfillment stays `queued` until a process that registered the handler runs `fulfillment.runOnce` or `payvora worker run --register`. A failed fulfillment handler does not remove `order.paid`. A repeated webhook does not insert another.
