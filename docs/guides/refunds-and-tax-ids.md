# Refunds and tax IDs

`orders.requestRefund` refunds a guest or account order through Stripe and cannot exceed the amount still collected. `admin.refund` accepts an order, purchase, payment log, Stripe invoice, or payment intent. `creditClawback` is `none`, `unspent_bonus_only`, or `unspent_full`. An open dispute throws `DISPUTE_OPEN`. Dispute events are `dispute.created`, `dispute.updated`, and `dispute.closed`.

`invoices.list` and `invoices.get` read Stripe invoices for the account. `accounts.listTaxIds`, `addTaxId`, and `deleteTaxId` store customer tax IDs on the Stripe customer.

Checkout and subscriptions send Stripe Automatic Tax only when `stripe.automaticTax` is true, with `automaticTaxFallback` as the retry. Guest quote tax stays zero.
