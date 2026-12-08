# Direct shared payment tokens

`POST /v1/orders/{orderId}/pay/spt`

```json
{ "shared_payment_token": "<token>" }
```

Headers: `Authorization: Bearer <order access token>` and `Idempotency-Key`.

The Stripe port checks the token, then confirms a PaymentIntent for the frozen order total. Amounts above the token cap return `SPT_AMOUNT_EXCEEDED`. A mismatched currency or an already used token returns `TOKEN_INVALID`. The same idempotency key returns the original PaymentIntent.

Do not place the token in MCP arguments, logs, or query strings. The MCP `pay_order` tool returns a Checkout URL instead.
