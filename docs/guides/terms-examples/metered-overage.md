# Metered overage

> **Example only. Not legal advice. No legal responsibility.**
>
> This file is an illustrative example for hosts that enable `metered-overage`. It is not a terms of service, not a contract, and not legal advice. Payvora, its authors, and its maintainers accept no legal responsibility of any kind for this example, for how a host uses it, or for any terms the host publishes. A qualified lawyer must review the host's terms before they go live.

## What this covers

Usage above included credits, billed on a later invoice through a Stripe Billing Meter. Requires `subscriptions` and `credits`. It stays off until the plan has a synced overage price and the account opts in.

## Example wording

If you turn on metered overage for a plan that offers it, use beyond your included credits is not refused solely because the included balance is gone. We record that extra use and add it to a later subscription invoice at the per-unit price shown for that plan when you opted in. You authorize that later charge on the card on file. Tax on the subscription invoice follows our tax terms.

Overage does not apply if you have not turned it on, or if the plan has no overage price. Turning it off stops new overage from being billed after the change. Use already recorded may still appear on the next invoice. Overage is not a cash balance and is not the same as buying a credit pack.

## Do not claim

Do not describe overage as an immediate Checkout charge. Payvora bills it on the subscription invoice.
