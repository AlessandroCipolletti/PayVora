# Automatic credit top-up

> **Example only. Not legal advice. No legal responsibility.**
>
> This file is an illustrative example for hosts that enable `auto-top-up`. It is not a terms of service, not a contract, and not legal advice. Payvora, its authors, and its maintainers accept no legal responsibility of any kind for this example, for how a host uses it, or for any terms the host publishes. A qualified lawyer must review the host's terms before they go live.

## What this covers

An off-session purchase of a plan's top-up pack when a debit would otherwise fail. Requires `subscriptions` and `credits`. The customer must opt in. It stays off until they do.

## Example wording

If you turn on automatic credit top-up, you authorize us to charge the card on your subscription, without asking again at that moment, for the smallest number of top-up packs that covers a debit your balance cannot pay. The pack and price are the ones on your current plan in your plan's primary currency. Tax may apply on that charge when our tax terms say so and Stripe can calculate it.

Top-up does not run if you turn it off, if your subscription is set to cancel, if the plan has no top-up price, or if your account is blocked from spending because of unpaid credit debt. If the charge fails, the action that needed the credits is refused and you are not granted those credits. You can turn top-up off at any time before the next debit. Turning it off does not refund packs already bought.

## Do not claim

Do not say top-up is on by default. Payvora refuses it until the account opts in.
