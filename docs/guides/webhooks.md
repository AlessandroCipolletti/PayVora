# Webhooks

Register `POST /internal/webhooks/stripe` on the raw request body. The adapter reads `stripe-signature` and rejects a bad signature before it grants credits or fulfills an order.

Create the Stripe webhook endpoint at API version `2026-11-18.endive`, the version Payvora sends on every request. Stripe renders each event with the endpoint's version. Payvora still handles an event whose `api_version` differs and keeps the raw payload. `payvora doctor` warns when a stored event was rendered with another version.

Handled events:

- `checkout.session.completed` activates a subscription, grants a credit pack, grants a one-time price, or marks a guest order paid
- `invoice.paid` grants renewal credits. A `subscription_create` invoice does not grant again
- `invoice.payment_failed` writes an audit row
- `customer.subscription.updated` and `customer.subscription.deleted` update the account
- `payment_intent.succeeded`, `payment_intent.processing`, `payment_intent.payment_failed`, and `payment_intent.canceled` settle or release the matching attempt or account purchase
- `charge.dispute.*` records the dispute and blocks a refund while it is open

Replay of the same Stripe event id is ignored. Treat the browser return URL as untrusted. Credits and fulfillment come from the verified event.

Express mounts `expressMiddleware` from `payvora/http` before `express.json()`. Nest and Next must not parse that route as JSON before Payvora sees the bytes. See [Express and Nest](express-nest.md) and [Next.js App Router](next-app-router.md).
