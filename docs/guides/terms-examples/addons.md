# Add-ons

> **Example only. Not legal advice. No legal responsibility.**
>
> This file is an illustrative example for hosts that enable `addons`. It is not a terms of service, not a contract, and not legal advice. Payvora, its authors, and its maintainers accept no legal responsibility of any kind for this example, for how a host uses it, or for any terms the host publishes. A qualified lawyer must review the host's terms before they go live.

## What this covers

Extra recurring items on a subscription, with a quantity. Requires `subscriptions`. An add-on that grants credits also needs `credits`.

## Example wording

You may add an optional recurring item to your subscription when we offer it. The price, billing period, quantity, and any credits it includes are shown before you confirm. The add-on is billed with your subscription and renews until you remove it or the subscription ends. Changing the quantity can change the price from the next invoice, including a prorated charge or credit that Stripe calculates. Removing an add-on stops future charges for it. It does not refund a period you already paid, except where our refund terms or the law require a refund.

Add-on credits, if any, are granted at checkout and at each renewal under the credit terms. They are not a separate subscription. If the subscription is past due, paused, or canceled, the add-on follows the subscription.

## Do not claim

Do not sell an add-on with credits if the credits feature is off. Payvora rejects a positive credit grant in that case.
