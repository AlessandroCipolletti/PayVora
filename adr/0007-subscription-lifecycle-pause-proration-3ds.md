# ADR 0007 — Subscription lifecycle, pause, proration, and 3DS

Hosts need the same subscription controls a billing page expects: cancel, undo that cancel, skip a paid cycle, switch interval, change currency, and recover a card authentication without treating the account as past due.

Direct cancel and reactivate stay on the Payvora API. A past-due subscription cancels immediately. Period-end cancel stores the reason and turns off automatic top-up. Reactivate clears that flag and emits `subscription.reactivated`. Billing Portal sessions take a Stripe configuration or a feature set, so a host can turn off self-serve cancel. A portal or Dashboard price change is matched back to `payvora_plan_prices` and updates `plan_id` and `billing_interval`.

Pause uses Stripe `pause_collection` with `void` and a resume time. Access continues until the paid period ends. A resume before that time clears the pause with no charge. A resume during the skipped cycle voids open invoices, re-anchors the billing cycle, and clears the pause only after `invoice.paid`. Debits stop while the pause window or a past-due status is active. Expire and refund still run.

Upgrades keep the subscription currency. `prorationMode` `none` resets the cycle, `stripe_proration` invoices Stripe's proration, and `unspent_credit_coupon` applies the unused prepaid amount as a one-time coupon. The first update uses `error_if_incomplete`. An authentication challenge retries with `pending_if_incomplete` and returns `requires_action`. The attempt is stored and resolved when a later invoice is paid. A new Checkout subscription cancels the previous Stripe subscription and ignores that subscription's deletion webhook.

`invoice.marked_uncollectible` ends the subscription. Schedule completion, release, and cancel clear a stale pending downgrade. `setup_intent.succeeded` pays the latest open invoice for a past-due subscription and refreshes status. Save offers grant credits once per cooldown.
