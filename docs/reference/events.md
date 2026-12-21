The Feature column is the registry owner. `core` is always on. A Stripe event and a domain event can share a name and still have different owners.

# Events

Payvora does not grant credits from the browser return URL. The signed webhook is the source of payment truth. A repeated Stripe event id is stored once and does not run the handler again.

## Stripe events that are handled

The registry patterns are `checkout.session.completed`, `payment_intent.*`, `charge.dispute.*`, `charge.refunded`, `invoice.paid`, `invoice.marked_uncollectible`, `invoice.payment_failed`, `subscription_schedule.completed`, `subscription_schedule.released`, `subscription_schedule.canceled`, `setup_intent.succeeded`, `customer.subscription.updated`, `customer.subscription.deleted`, `customer.subscription.trial_will_end`, and `setup_intent.setup_failed`. A row below marks each handled event. `payment_intent.*` and `charge.dispute.*` are core. The destination list for each preset is in [Features](../features.md#stripe-events-by-preset).

| Event | Effect | Feature |
| --- | --- | --- |
| `checkout.session.completed` | Marks the Checkout paid and grants the plan, package, one-time credits, or guest fulfillment | core |
| `invoice.paid` | Grants credits on a renewal or a flagged upgrade. `subscription_create` is ignored here because Checkout already granted the first period. A send-invoice custom contract and a trial conversion are the exceptions: those first invoices activate the account | subscriptions |
| `invoice.marked_uncollectible` | Records `invoice.uncollectible` and ends the subscription when the invoice belongs to one | subscriptions |
| `invoice.payment_failed` | Writes an audit row for the invoice | subscriptions |
| `subscription_schedule.completed`, `subscription_schedule.released`, `subscription_schedule.canceled` | Clears a pending downgrade stored against that schedule | subscriptions |
| `setup_intent.succeeded` | Pays the latest open invoice on past-due subscriptions for that customer | subscriptions |
| `customer.subscription.updated` | Updates cancel-at-period-end, status, period end, and whether auto top-up stays on | subscriptions |
| `customer.subscription.deleted` | Clears the plan and expires the remaining credits | subscriptions |
| `customer.subscription.trial_will_end` | Emits `trial.ending_soon` for a native Stripe trial | trials |
| `setup_intent.setup_failed` | Records a card-testing signal and cancels the SetupIntent after the failed-card cap | trials |
| `contract.invoice_created` | A custom contract checkout URL or hosted invoice URL is ready for the host to deliver | custom-contracts |
| `trial.started` | A native trial checkout or a card-required trial grants its credits | trials |
| `trial.ending_soon` | Stripe reports that a native trial is about to end | trials |
| `trial.reminder_due` | A card-required trial is inside the reminder window | trials |
| `trial.converted` | A card-required trial becomes a subscription | trials |
| `trial.canceled` | A card-required trial is canceled and its credits expire | trials |
| `trial.charge_failed` | Automatic conversion gives up after a hard decline or the last retry | trials |
| `trial.setup_failed` | Saving a trial card failed | trials |
| `payment_intent.processing` | Leaves the attempt or account purchase blocking | core |
| `payment_intent.succeeded` | Settles a guest attempt, or an account purchase that is not Checkout, after credits are granted | core |
| `payment_intent.payment_failed` | Releases the channel | core |
| `payment_intent.canceled` | Releases the channel and marks the purchase canceled | core |
| `charge.refunded` | Records a full or partial refund made in Stripe and can claw back unspent credits | core |
| `charge.dispute.*` | Records the dispute on the order, purchase, or payment. An open dispute blocks refunds with `DISPUTE_OPEN` | core |

Checkout purchases settle from `checkout.session.completed`. A PaymentIntent webhook does not settle a purchase whose channel is Checkout.

`payvora reconcile --apply` retrieves a processing PaymentIntent. Succeeded settles. A terminal failure releases the channel. A still-processing intent is reported and left in place.

## Domain events

Billing changes write a typed `PayvoraDomainEvent` in the same database transaction as the mutation. `tax.charged_untaxed` and `tax.location_missing` are described in [Tax](../guides/tax.md). A rolled-back transaction leaves no row and does not call listeners. After commit, `events.on(type, handler)` and `events.on('*', handler)` run in this process. `events.off` removes a handler.

| Event | When it is written | Feature |
| --- | --- | --- |
| `tax.charged_untaxed` | A charge or new subscription went through without tax after `charge_untaxed`, or Stripe finalized an invoice with automatic tax disabled because the location was missing | core |
| `tax.location_missing` | An off-session charge stopped because the customer tax location is unrecognized | core |
| `subscription.created` | Checkout or a machine charge activates a subscription | subscriptions |
| `subscription.renewed` | A renewal invoice is paid | subscriptions |
| `subscription.upgraded` | An upgrade invoice is paid | subscriptions |
| `subscription.downgrade_scheduled` | A downgrade is scheduled for period end | subscriptions |
| `subscription.downgraded` | A scheduled downgrade is applied | subscriptions |
| `subscription.canceled` | Stripe deletes the subscription | subscriptions |
| `subscription.cancel_scheduled` | Cancel at period end turns on | subscriptions |
| `subscription.cancel_reverted` | Cancel at period end turns off | subscriptions |
| `subscription.reactivated` | The host clears a scheduled cancel | subscriptions |
| `subscription.paused` | A skip-a-cycle pause is scheduled | subscriptions |
| `subscription.resumed` | A pause is cleared or a skipped cycle is paid | subscriptions |
| `subscription.seats_updated` | The seat quantity changes | seats |
| `subscription.addon_attached` | A recurring add-on is attached | addons |
| `subscription.addon_detached` | A recurring add-on is removed | addons |
| `subscription.past_due` | A subscription enters past-due status | subscriptions |
| `subscription.recovered` | A past-due subscription returns to active | subscriptions |
| `invoice.paid` | A renewal or upgrade invoice is paid | core |
| `invoice.payment_failed` | Stripe reports a failed invoice | core |
| `invoice.uncollectible` | Stripe marks an invoice uncollectible | core |
| `credit.granted`, `credit.debited`, `credit.refunded`, `credit.expired` | The credit ledger changes | credits |
| `credit.auto_top_up` | An automatic top-up pack is granted | auto-top-up |
| `credit.threshold_crossed` | Usage crosses a configured percent of the period allowance | credits |
| `credit.reserved` | Credits are held for a job | credit-reservations |
| `credit.captured` | A hold is settled at the actual cost | credit-reservations |
| `credit.released` | A hold is returned | credit-reservations |
| `credit.reservation_expired` | A hold passes its time limit and is returned | credit-reservations |
| `credit.debt_incurred` | A clawback cannot recover credits that were already spent | credit-debt |
| `credit.debt_repaid` | An incoming credit grant pays down credit debt | credit-debt |
| `credit.debt_forgiven` | An admin forgives credit debt | credit-debt |
| `credit.drip_issued` | A later monthly drip of an annual subscription is granted | credit-drips |
| `order.paid` | A guest order is paid. One row per order | guest-orders |
| `order.fulfilled`, `order.failed` | Fulfillment succeeds or fails | guest-orders |
| `payment.refunded` | An order, purchase, or external Stripe refund is recorded | core |
| `dispute.created` | A dispute is opened | core |
| `dispute.updated` | A dispute status changes | core |
| `dispute.closed` | A dispute is closed | core |
| `voucher.created` | An admin creates a voucher batch | vouchers |
| `voucher.redeemed` | An account redeems a voucher code | vouchers |
| `voucher.expired` | A voucher grant reaches its expiry | vouchers |
| `voucher.revoked` | An admin claws back a voucher grant | vouchers |
| `voucher.batch_threshold_crossed` | A batch crosses 50%, 80%, or 100% of its redemption capacity | vouchers |

`subscription.created`, `subscription.renewed`, `subscription.upgraded`, `invoice.paid`, and `order.paid` include `subtotalMinor`, `discountMinor`, `taxMinor`, `totalMinor`, `taxBehavior`, and `taxStatus` (`taxed`, `untaxed`, `not_applicable`, or `unknown`). `payment.refunded` includes those fields for the refunded tax and `taxEstimated` when the tax amount is a proportional estimate.

Each threshold is emitted once for a batch. A redemption that jumps across more than one threshold emits each newly crossed value. Payvora does not send the codes. The host delivers them.

A listener that throws does not undo the billing change. The row stays pending, `attempts` increases, and `next_attempt_at` moves out by exponential backoff, capped at one hour. After `max_attempts` (8) the row becomes `dead_letter`. `outbox.processBatch({ limit, leaseMs })` claims due rows, runs listeners, and publishes or retries them. `outbox.listDeadLetters` and `outbox.replay(id)` retry one dead letter. Admin HTTP exposes `GET /v1/admin/outbox/dead-letters` and `POST /v1/admin/outbox/{id}/replay`.

`payvora worker run --register` claims one async fulfillment job and then drains a batch of outbox rows. `payvora doctor` reports pending and dead-letter counts. `payvora reconcile` reports unpublished rows and dead letters.

The order access token stays valid after payment, so the result can be downloaded again. Async fulfillment stays `queued` until a process that registered the handler runs `fulfillment.runOnce` or `payvora worker run --register`. A failed fulfillment handler does not remove `order.paid`. A repeated webhook does not insert another.

A host may notify owners with NotiVora by calling `payvoraOwnerNotice` from `notivora/types` with the Payvora `accountId` as the tenant id, then calling `send`. Payvora works without NotiVora.
