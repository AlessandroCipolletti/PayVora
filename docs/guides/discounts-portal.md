# Discounts, portal, and subscription changes

## Discounts

Admin code upserts a discount, syncs it to a Stripe coupon and promotion code, then optionally deactivates it. Public validate runs before Checkout.

Usage modes:

- `single_global` — one successful redemption total
- `once_per_user` — requires `userId`; one redemption per user

Optional fields: `expiresAt`, `maxRedemptions`, `restrictedPlanId` (subscription only), `appliesToSubscription`, `appliesToCreditPackage`.

Subscription Checkout always sets Stripe `payment_method_collection` to `always`, including a 100% first invoice. Redemptions are idempotent on the Stripe checkout session id.

## Portal and plan changes

Owners create a Customer Portal session with a return URL when the account has a Stripe customer.

`subscriptions.change`:

- `upgrade` — immediate Stripe update, no proration, cycle restarts, full credit grant on the paid invoice
- `downgrade` — Stripe subscription schedule; current plan stays until period end
- no subscription yet — returns `{ kind: 'checkout', url }`

Cancel a pending downgrade with `cancelScheduledDowngrade`. `payvora reconcile --apply` lands due downgrades.

Account reads include `pendingDowngradePlanId` and `pendingDowngradePlanName`.

## Admin lists

`/v1/admin/*` requires `isAdmin`. Accounts, payments, audit, and discount redemptions accept `q`, `cursor`, and `limit`. Grant credits with `POST /v1/admin/credits/grant`.
