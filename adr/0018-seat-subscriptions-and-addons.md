# 0018. Seat subscriptions and recurring add-ons

A team subscription can bill a mutable seat count, and a host can attach recurring add-ons to the same Stripe subscription.

## Decision

- `seat_quantity` defaults to 1. `creditsScaleWithSeats` defaults to false, so existing plans keep granting the unscaled amount.
- The host owns team membership and passes an integer quantity. Payvora does not store a per-seat user table.
- Add-ons are Stripe subscription items. Checkout can include them, and a live subscription can attach, resize, or detach them.
- Checkout and renewal grants use plan credits times the seat multiplier, plus each active add-on's credits times its quantity. An annual monthly drip scales the drip amount by seats and includes add-on credits only in the immediate grant.
- Raising the seat count grants only the extra credits. Lowering it does not claw credits back.
- A Customer Portal `subscription.updated` event stores the new quantity and add-on rows without a second grant.

## Consequences

Schema 19 is required. Seat and add-on quantities stay whole integers. Proration follows the caller's `prorationMode`. Membership authorization stays in the host application.
