# Subscription lifecycle

`subscriptions.change` upgrades immediately or schedules a downgrade. `previewChange` shows the proration before the host confirms. `cancel` ends the subscription at period end or immediately. `reactivate` undoes a scheduled cancel. `cancelScheduledDowngrade` drops a pending downgrade. `renewEarly` starts the next period now.

`pause` sets a pause window. `resume` clears it. A pause that the plan does not allow throws `PAUSE_NOT_ALLOWED`. Spending while paused throws `SUBSCRIPTION_PAUSED`. Spending while past due throws `SUBSCRIPTION_PAST_DUE`.

`updateSeats`, `attachAddon`, `updateAddonQuantity`, and `detachAddon` change the subscription items. `grantSaveOffer` grants credits once per cooldown and throws `SAVE_OFFER_COOLDOWN` when the cooldown is still open. `applyDueDowngrades` applies downgrades whose date has arrived. `reconcile --apply` runs that pass.
