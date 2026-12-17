# Agent payments (shared payment token and machine payments)

> **Example only. Not legal advice. No legal responsibility.**
>
> This file is an illustrative example for hosts that enable `agent-payments`. It is not a terms of service, not a contract, and not legal advice. Payvora, its authors, and its maintainers accept no legal responsibility of any kind for this example, for how a host uses it, or for any terms the host publishes. A qualified lawyer must review the host's terms before they go live.

## What this covers

Paying an order with a Stripe shared payment token or a machine-payment challenge, in addition to Checkout. Requires `catalog` and either `guest-orders` or `account-purchases`. This is a fiat card charge. It is not cryptocurrency. Payvora does not add tax onto that charge.

## Example wording

If you connect an agent or wallet that can pay on your behalf, you authorize that agent to pay orders you, or the agent, create in our service, up to the amount and currency of that order. A machine payment starts as a challenge for an exact amount. The payment must match that amount, currency, and merchant profile. A credential that does not match, or that arrives after the challenge expires, does not pay the order. Sending the same credential again after a successful payment does not charge you twice.

A shared payment token is a credential that can spend money. You must not publish it, and we will not ask you to paste it into a chat tool description. You are responsible for agents you authorize. A payment an authorized agent completes is your payment.

Checkout and an agent payment cannot both be in progress for the same order. This charge is the final amount shown. We do not add tax on top of a shared-payment-token or machine-payment charge. If the order is for a subscription, later renewals are charged as the subscription terms describe, and those renewals may include tax when our tax terms say so.

We may turn these payment methods off. Live charges require us to authorize live mode. Until then, only test payments are possible.

## Do not claim

Do not say Payvora supports crypto, Stripe Managed Payments, or tax added on the agent charge itself. Do not say the SDK is the wallet.
