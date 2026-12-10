# Machine Payments Protocol

Enable the `mpp` channel and set a Stripe business profile id.

`POST /v1/orders/{orderId}/pay/mpp` with `Authorization: Bearer <order access token>` and no payment credential returns **402** and:

```http
WWW-Authenticate: Payment method="stripe", intent="charge", amount="500", currency="usd", profile="profile_...", challenge="ch_..."
```

The buyer obtains a scoped shared payment token from their wallet and retries with `Authorization: Payment <credential>`. Send the order access token in `x-order-access-token` (or `accessToken` in the JSON body). Payvora confirms one PaymentIntent for that challenge, using idempotency key `mpp:{challengeId}`. A replay returns the same receipt and does not create another charge.

An explicit `challengeId` must belong to the order, or the response is `CHALLENGE_NOT_FOUND`. That rejection does not leave an open attempt when the order has no challenge yet. Two requests without a credential share one open challenge. After the challenge expires, a request without a credential mints a new 402. A credential for an expired challenge returns `TOKEN_EXPIRED`. FakeStripe rejects a credential whose challenge, amount, currency, or business profile does not match the order. The amount must be exact. The open challenge stays in place after that rejection. RealStripe does not perform that binding check. A paid replay returns the stored receipt. If the receipt row was missed after a successful charge, the replay writes it from the PaymentIntent already on the attempt and does not charge again.

A pending confirm returns `PAYMENT_PENDING`. Retry the same challenge. `payvora reconcile --apply` does not expire a `processing` attempt that already has a PaymentIntent.

An open Checkout or SPT attempt on the same order returns `CHANNEL_CONFLICT`. Reconcile expires a Checkout attempt that is still `attempting` and has no PaymentIntent after 15 minutes, and expires that Stripe Checkout Session. Discovery reports MPP `configured` only when the channel is on and a business profile id is set. `enabledLive` stays false until live mode, the channel, the profile, and `PAYVORA_LIVE_AUTHORIZED=true` all agree.

This is the Stripe fiat charge shape used by Payvora. It is not a crypto MPP session. MCP does not accept the payment credential.

## Tax

An MPP charge is a final amount. Payvora does not add tax to it. That includes a guest order, a credit pack, and the first subscription period. Later renewals use Stripe Tax when `stripe.tax.mode` is `stripe_tax`. Managed Payments is not supported. A host that needs tax on this charge uses Checkout, or prices and collects tax outside Payvora. See [Tax](tax.md).
