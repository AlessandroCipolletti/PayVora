# Adapter contracts

The host implements authentication and, when it replaces Stripe, the `StripePort`. Payvora implements the HTTP handler and the storage driver.

## Authenticate

```ts
type AuthenticatedPrincipal = {
  accountId?: string
  isOwner?: boolean
  isAdmin?: boolean
}
```

`createPayvoraHandler` calls `authenticate(request)` for owner and admin routes. Return `null` when the caller is anonymous. Owner routes need `accountId` and `isOwner` or `isAdmin`. Admin routes need `isAdmin`.

Do not trust `accountId` from a browser JSON body. The handler strips it and uses the principal.

Order routes do not use this callback. They use the bearer access token.

The webhook route does not use this callback. It requires the raw body and a valid `stripe-signature`.

## Express

`expressMiddleware` from `payvora/http` turns a Node request into that Web `Request` and writes the Web `Response` back. Mount it before `express.json()` on the Payvora paths, including `POST /internal/webhooks/stripe`. It does not read `req.body`. A parser that already consumed the stream fails the request and names that mount order. `node:http` can pass the same function to `createServer`. Nest and Next keep their own Web `Request` mounts.

## StripePort

`createPayvora(config, { stripe })` accepts a port. Tests pass `FakeStripe` from `payvora/stripe`. Production uses the built-in client when no port is injected.

The port must implement:

- `ensureProduct`, `ensureRecurringPrice`, `ensureOneTimePrice`, `deactivatePrice`
- `createCustomer`, `createCheckoutSession`, `expireCheckoutSession`, `createPortalSession`
- `retrieveSubscription`, `updateSubscription`, `createSubscriptionSchedule`, `releaseSubscriptionSchedule`
- `payOffSession` for off-session top-up
- `createCoupon`, `createPromotionCode`, `deactivatePromotionCode`
- `verifySpt` before `confirmSptPayment`
- `retrievePaymentIntent` for reconcile
- `retrievePrice`, `retrieveTaxSettings`, and `listTaxRegistrations` for the tax doctor and reconcile
- `enableSubscriptionAutomaticTax` is the only call that turns automatic tax on for a subscription that does not already have it
- `refundPayment`
- `createSubscriptionFromCharge` for a first period collected by SPT or MPP

`verifySpt` must fail closed. RealStripe reads the granted token and then confirms. FakeStripe checks amount, currency, expiry, single use, and, for MPP, challenge and profile binding.

`createSubscriptionFromCharge` must not collect the first period a second time. Revalidate that on a live Stripe account before `PAYVORA_LIVE_AUTHORIZED=true`. The tests do not call the live network.

## Storage

The host passes `storage.databaseUrl`. Payvora creates only `payvora_*` tables. Supported schemes are `sqlite:`, `postgres:` / `postgresql:`, and `mysql:` / `mariadb:`. Missing `pg` or `mysql2` throws `STORAGE_DRIVER_MISSING`.

## Register module

A worker register module exports a function that receives the Payvora instance and calls `registerService` for every async handler. The CLI imports it with `pathToFileURL` before `fulfillment.runOnce`. Handlers are in memory. A second process does not see them until it loads the same module.
