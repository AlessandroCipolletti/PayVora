# Trials

Read the open card-required trial with `accounts.get(accountId).activeTrial`, `trials.getForAccount(accountId)`, or `GET /v1/trials/current`. Do not query `payvora_trials`. `activeTrial` is an `ActiveTrialSummary`. `getForAccount` and each `listForAccount` row are an `AccountTrialView`. Both types are exported from `payvora/types`.

`activeTrial` and `getForAccount` are `null` when no trial is open (`pending_card`, `active`, or `converting`) or when the `trials` feature is disabled. `trials.listForAccount(accountId)` returns every trial for the account, newest first, including `converted`, `canceled`, and `failed` rows.

During an active SetupIntent trial the account `status` is `'trialing'` and `stripeSubscriptionId` is `null` until conversion. `activeTrial.status` is `'active'` in that window. The read APIs omit payment method ids, card fingerprints, card numbers, and Stripe secrets. `hasPaymentMethod` is true when a card is saved. `targetPlanName` is the plan name, or `null` when that plan is missing.

```ts
const account = await payvora.accounts.get(accountId)
const open = account?.activeTrial
const same = await payvora.trials.getForAccount(accountId)
const history = await payvora.trials.listForAccount(accountId)
```

`GET /v1/trials/current` is owner-authenticated. It uses `principal.accountId` and returns `{ trial }` from `trials.getForAccount`. `{ trial: null }` means no open trial.

`trials.createSetupIntent` collects a payment method before a trial. Omit `allowedPaymentMethodTypes` and Payvora sends Stripe `automatic_payment_methods`, so the SetupIntent offers the payment methods enabled in the Stripe Dashboard. Pass a list such as `['card']` or `['card', 'sepa_debit']` and Payvora sends that list as `allowed_payment_method_types` instead. The host chooses the list. Payvora does not pick a method set for one product. An empty list, a duplicate-only mistake, or a token that is not a lowercase Stripe type id is `INVALID_INPUT`. The same field exists on `stripe.createSetupIntent` when the host creates the SetupIntent itself, for example to replace a saved card. Do not send `payment_method_types`. The pinned Stripe API rejects it.

Stripe Link, Apple Pay, and Google Pay are wallets on the Payment Element. Hide those in the browser with the Payment Element `wallets` option. They are not entries in `allowedPaymentMethodTypes`.

`POST /v1/trials/setup-intent` accepts the same optional `allowedPaymentMethodTypes` field. The host server should set it. Do not let an untrusted browser choose a wider list than the product allows.

`trials.start` opens the trial on that SetupIntent, grants `trialCredits`, and remembers the target plan. `replacePaymentMethod` and `switchTargetPlan` update the saved payment method or the plan that conversion will buy. `convertNow` starts that subscription. `cancel` ends the trial.

`processDue` sends the reminder, converts a trial whose duration has elapsed, and retries a failed charge. `completeFromSubscription`, `noteSetupFailed`, and `noteTrialEnding` record the Stripe outcomes. A card that cannot start a trial throws `TRIAL_NOT_ALLOWED`. A declined card throws `CARD_DECLINED`.

Checkout can also pass `trialPeriodDays` on `createSubscription`. That path uses Stripe's subscription trial. The SetupIntent path is the card-required trial.
