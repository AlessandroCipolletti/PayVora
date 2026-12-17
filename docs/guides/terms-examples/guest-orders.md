# Guest orders

> **Example only. Not legal advice. No legal responsibility.**
>
> This file is an illustrative example for hosts that enable `guest-orders`. It is not a terms of service, not a contract, and not legal advice. Payvora, its authors, and its maintainers accept no legal responsibility of any kind for this example, for how a host uses it, or for any terms the host publishes. A qualified lawyer must review the host's terms before they go live.

## What this covers

A price quote, an order, payment, and fulfillment for a buyer who may not have an account. Requires `catalog`. Quotes expire.

## Example wording

You may buy a listed service without an account. Before you pay, we show a quote: the service, the amount, and the currency. A quote is valid only until it expires. An expired quote cannot be paid. When you create an order you receive a secret access token. Anyone with that token can view the order and pay it. You are responsible for keeping the token private. We are not responsible for a payment made by someone you shared it with.

You pay by the method we offer for that order. The order is paid only when the payment succeeds. You may cancel an unpaid order. After payment, delivery follows the service description. If we cannot deliver, our refund terms describe whether you can request a refund and for how much. A refund cannot exceed what you paid. We may refuse a refund request that these terms do not allow.

A receipt is evidence of the payment we recorded. It is not a tax invoice unless we also issue one.

## Do not claim

Do not say a guest order creates a subscription unless the service is a subscription and the subscription terms also apply. Do not log or put the order access token in public pages.
