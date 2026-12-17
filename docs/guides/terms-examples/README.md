# Example terms topics by Payvora feature

> **Example only. Not legal advice. No legal responsibility.**
>
> These files are illustrative examples of topics a host application may want to cover in its own customer terms when it enables a Payvora capability. They are not a terms of service, not a contract, and not legal advice. Payvora, its authors, and its maintainers accept no legal responsibility of any kind for these examples, for how a host uses them, for omissions, or for any terms the host publishes. Laws differ by country, product, and customer. A qualified lawyer must review the host's terms before they go live. Do not paste these files into production terms without that review.
>
> Payvora is a library inside the host's application. It is not the merchant, not the seller, and not a party to the host's customer contract. It does not provide a hosted control plane or Payvora customer accounts. The host sells on its own Stripe account. Stripe's terms also apply to payment processing.

Use one file for each capability the host actually turns on. Core is always on. Tax is not a selectable feature. It is configured with `stripe.tax` and is covered in [core](core.md).

Copy only the sections that match the host's enabled set (`payvora features list`). Do not describe a feature the host has not enabled.

| Capability | File |
| --- | --- |
| Core (always on), including tax configuration | [core.md](core.md) |
| `catalog` | [catalog.md](catalog.md) |
| `credits` | [credits.md](credits.md) |
| `credit-reservations` | [credit-reservations.md](credit-reservations.md) |
| `credit-debt` | [credit-debt.md](credit-debt.md) |
| `subscriptions` | [subscriptions.md](subscriptions.md) |
| `auto-top-up` | [auto-top-up.md](auto-top-up.md) |
| `metered-overage` | [metered-overage.md](metered-overage.md) |
| `account-purchases` | [account-purchases.md](account-purchases.md) |
| `discounts` | [discounts.md](discounts.md) |
| `guest-orders` | [guest-orders.md](guest-orders.md) |
| `agent-payments` | [agent-payments.md](agent-payments.md) |
| `custom-contracts` | [custom-contracts.md](custom-contracts.md) |
| `trials` | [trials.md](trials.md) |
| `catalog-versions` | [catalog-versions.md](catalog-versions.md) |
| `vouchers` | [vouchers.md](vouchers.md) |
| `credit-drips` | [credit-drips.md](credit-drips.md) |
| `addons` | [addons.md](addons.md) |
| `seats` | [seats.md](seats.md) |
