# Account purchases

> **Example only. Not legal advice. No legal responsibility.**
>
> This file is an illustrative example for hosts that enable `account-purchases`. It is not a terms of service, not a contract, and not legal advice. Payvora, its authors, and its maintainers accept no legal responsibility of any kind for this example, for how a host uses it, or for any terms the host publishes. A qualified lawyer must review the host's terms before they go live.

## What this covers

Signed-in purchases of a credit package, a one-time price, or a subscription, including an off-session charge for a credit package when the host offers it. Requires `catalog`.

## Example wording

When you are signed in, you may buy the credit packages, one-time items, and subscriptions we show, by completing checkout. The price, currency, and what you receive are shown before you pay. A one-time purchase is not a subscription and does not renew. A credit package adds credits under the credit terms after the payment succeeds. If the payment fails or you abandon checkout, you are not charged and you do not receive the item.

If we offer an off-session pack purchase, you authorize us to charge a saved card without a new checkout page. We will show the pack and amount before you confirm that authorization. A failed off-session charge does not grant the credits.

Buying a subscription through this path is the start of a recurring plan under the subscription terms, not a one-time payment.

## Do not claim

Do not mix this with guest checkout. Guest buyers are covered only if `guest-orders` is enabled.
