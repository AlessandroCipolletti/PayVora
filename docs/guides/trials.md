# Trials

`trials.createSetupIntent` collects a card before a trial. `trials.start` opens the trial on that SetupIntent, grants `trialCredits`, and remembers the target plan. `replacePaymentMethod` and `switchTargetPlan` update the card or the plan that conversion will buy. `convertNow` starts that subscription. `cancel` ends the trial.

`processDue` sends the reminder, converts a trial whose duration has elapsed, and retries a failed charge. `completeFromSubscription`, `noteSetupFailed`, and `noteTrialEnding` record the Stripe outcomes. A card that cannot start a trial throws `TRIAL_NOT_ALLOWED`. A declined card throws `CARD_DECLINED`.

Checkout can also pass `trialPeriodDays` on `createSubscription`. That path uses Stripe's subscription trial. The SetupIntent path is the card-required trial.
