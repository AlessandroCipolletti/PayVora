# 0012. Native trials and card-required SetupIntent trials

Trials stay opt-in. An app that never passes a trial length or calls the trial API does not create trial rows.

## Decision

- `checkout.createSubscription` accepts `trialPeriodDays` and sends it as Stripe `trial_period_days`. The account stays `trialing` and can spend the credits granted at checkout. `customer.subscription.trial_will_end` emits `trial.ending_soon`.
- A card-required trial saves a card with a SetupIntent, then grants an integer trial lot that expires when the trial ends.
- `beforeStartTrial` runs before that grant. The host uses it to refuse a prepaid card, a reused fingerprint, or its own abuse signals.
- `trials.processDue` reminds once, then creates the subscription off session. A retryable decline waits 24 hours and then 48 hours. The last attempt can charge `stepDownPlanId`. A hard decline stops.
- `trials.convertNow` can return a 3DS client secret. The paid invoice completes the trial.
- `setup_intent.setup_failed` stores a signal. The third failure cancels that SetupIntent and further setup attempts.

## Consequences

Schema 13 is required. Device, IP, and email checks stay in the host hook. Payvora does not send the reminder email. It emits `trial.reminder_due`.
