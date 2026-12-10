# Direct shared payment tokens

`POST /v1/orders/{orderId}/pay/spt`

```json
{ "shared_payment_token": "<token>" }
```

Headers: `Authorization: Bearer <order access token>` and `Idempotency-Key`.

The Stripe port checks the token, then confirms one PaymentIntent for the frozen order total. Amounts above the token cap return `SPT_AMOUNT_EXCEEDED`. A mismatched currency, an already used token, or a failed confirm returns `TOKEN_INVALID`. An expired token returns `TOKEN_EXPIRED`. A missing token returns `INVALID_INPUT`.

Confirm and fulfillment run under the order lock. A second call with another idempotency key waits and does not open a second PaymentIntent. A pending confirm (`processing` or `requires_action`) returns `PAYMENT_PENDING` (HTTP 202) and keeps the attempt in `processing`. Retry the same attempt; the Stripe idempotency key is the one stored on that attempt. A rejected token fails that attempt immediately, so Checkout or MPP can pay. A later call with a new idempotency key can start another SPT attempt.

`payvora reconcile --apply` expires `attempting` rows that have no PaymentIntent, after 15 minutes. A `processing` attempt is retrieved: a succeeded PaymentIntent settles the order, a terminal failure releases the channel, and a still-processing intent stays open so Checkout and MPP remain blocked.

FakeStripe checks amount, currency, expiry, and single use. RealStripe sends `payment_method_data[shared_payment_granted_token]` and does not re-check challenge or profile binding. Live SPT eligibility is a human decision. `enabledLive` stays false until live mode, the channel, and `PAYVORA_LIVE_AUTHORIZED=true` all agree. SPT does not require a business profile.

Do not place the token in MCP arguments, logs, or query strings. The MCP `pay_order` tool returns a Checkout URL instead.

## Tax

An SPT charge is a final amount. Payvora does not add tax to it. That includes a guest order, a credit pack, and the first subscription period. Later renewals use Stripe Tax when `stripe.tax.mode` is `stripe_tax`. A host that needs tax on this charge uses Checkout, or prices and collects tax outside Payvora. See [Tax](tax.md).
