# 0009. Refunds, disputes, invoices, tax, and discounts stay aligned with Stripe

Payvora records money that moves in Stripe even when the refund or dispute did not start in Payvora.

## Decision

- An admin refund can target an order, a purchase, a payment log, a Stripe invoice, or a payment intent.
- A full refund can claw back only unspent bonus credits, every unspent credit from the originating lots, or none.
- `charge.refunded` updates the same refunded totals and can apply the configured clawback.
- Disputes attach to the guest order, the account purchase, and the payment log. An open dispute blocks a refund.
- Invoice listing reads Stripe. Reporting currency totals use a host-supplied rate function and add no HTTP client.
- Automatic Tax and customer tax IDs are opt-in.
- A discount has a duration, can target several plans or a one-time price, and editing it replaces the Stripe coupon. Checkout can allow promotion codes only when a code is not already applied. `resolveBestOffer` returns one winner.

## Consequences

Schema 10 is required. Hosts pass `fxRateProvider` when they want reporting totals. Tax is now `stripe.tax`. Payvora never computes tax. See [0021](0021-tax-scope.md).
