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

`trials.createSetupIntent` collects a card before a trial. `trials.start` opens the trial on that SetupIntent, grants `trialCredits`, and remembers the target plan. `replacePaymentMethod` and `switchTargetPlan` update the card or the plan that conversion will buy. `convertNow` starts that subscription. `cancel` ends the trial.

`processDue` sends the reminder, converts a trial whose duration has elapsed, and retries a failed charge. `completeFromSubscription`, `noteSetupFailed`, and `noteTrialEnding` record the Stripe outcomes. A card that cannot start a trial throws `TRIAL_NOT_ALLOWED`. A declined card throws `CARD_DECLINED`.

Checkout can also pass `trialPeriodDays` on `createSubscription`. That path uses Stripe's subscription trial. The SetupIntent path is the card-required trial.
