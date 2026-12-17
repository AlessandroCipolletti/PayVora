# Seats

> **Example only. Not legal advice. No legal responsibility.**
>
> This file is an illustrative example for hosts that enable `seats`. It is not a terms of service, not a contract, and not legal advice. Payvora, its authors, and its maintainers accept no legal responsibility of any kind for this example, for how a host uses it, or for any terms the host publishes. A qualified lawyer must review the host's terms before they go live.

## What this covers

A seat quantity on the subscription, defaulting to 1. Requires `subscriptions`. If the plan scales credits with seats, `credits` is also required.

## Example wording

Some plans are priced per seat. The seat count is the quantity you choose, and the subscription price is the per-seat price times that quantity, plus tax if our tax terms add tax. You authorize us to charge for the quantity on your subscription at renewal and when you change quantity. Increasing seats can produce a prorated charge for the rest of the period. Decreasing seats can produce a prorated credit on a later invoice, as Stripe calculates it. We may require a minimum of one seat.

If the plan says included credits scale with seats, the credit grant is the plan amount times the seat count. Raising the seat count grants only the extra credits for the additional seats. Lowering the seat count does not remove credits already granted. Future grants use the new count. Credits still follow the expiry, rollover, and cancellation rules.

You are responsible for who you allow to use seats on your account. Seat fees are not refundable solely because a person stopped using a seat, except where these terms or the law say otherwise.

## Do not claim

Do not say lowering seats claws credits back. Payvora does not take credits back when the seat count drops.
