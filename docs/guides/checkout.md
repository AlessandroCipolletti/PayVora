# Checkout

1. Upsert a plan or one-time price.
2. `syncPlan` / `syncCreditPackage` / `syncOneTimePrice`. Stripe prices are immutable. A changed amount deactivates the old price and stores a new id.
3. Create a Checkout session. Subscription mode collects a payment method even when a coupon makes the first invoice zero.
4. Send the customer to `session.url`.
5. Treat the success URL as a hint. Grant credits only from a verified webhook.

Handled events:

- `checkout.session.completed` activates a subscription, grants included credits, grants a credit pack, grants one-time credits for the charged currency, or fulfills a guest order
- `invoice.paid` grants renewal credits and full upgrade credits. `subscription_create` invoices do not grant again
- `customer.subscription.updated` stores cancel-at-period-end and disables auto top-up while cancel is set
- `customer.subscription.deleted` zeros credits

Credit pack checkout requires an active subscription that is not set to cancel. If the webhook arrives after cancellation, Payvora records `credit_package_rejected` and refunds the PaymentIntent when one exists.

Local fake flow: construct `FakeStripe`, pass it as the second argument to `createPayvora`, complete the session with `stripe.completeCheckout(session.id)`, then `payvora.webhooks.handleEvent`.
