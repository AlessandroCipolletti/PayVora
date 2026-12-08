# Machine Payments Protocol

Enable the `mpp` channel and set a Stripe business profile id.

`POST /v1/orders/{orderId}/pay/mpp` with `Authorization: Bearer <order access token>` and no payment credential returns **402** and:

```http
WWW-Authenticate: Payment method="stripe", intent="charge", amount="500", currency="usd", profile="profile_...", challenge="ch_..."
```

The buyer obtains a scoped shared payment token from their wallet and retries with `Authorization: Payment <credential>`. Payvora confirms one PaymentIntent for that challenge. A replay returns the same receipt and does not create another charge.

An open Checkout attempt on the same order returns `CHANNEL_CONFLICT` until that attempt is paid, or until `payvora reconcile --apply` expires it after 15 minutes. Discovery reports `enabledLive: false` until the host turns on live authorization.

This is the Stripe fiat charge shape used by Payvora. It is not a crypto MPP session.
