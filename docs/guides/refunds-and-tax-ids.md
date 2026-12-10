# Refunds and tax IDs

`orders.requestRefund` refunds a guest or account order through Stripe and cannot exceed the amount still collected. `admin.refund` accepts an order, purchase, payment log, Stripe invoice, or payment intent. `creditClawback` is `none`, `unspent_bonus_only`, or `unspent_full`. An open dispute throws `DISPUTE_OPEN`. Dispute events are `dispute.created`, `dispute.updated`, and `dispute.closed`.

`invoices.list` and `invoices.get` read Stripe invoices for the account. `accounts.listTaxIds`, `addTaxId`, and `deleteTaxId` store customer tax IDs on the Stripe customer.

Checkout and off-session invoices send Stripe Automatic Tax only when `stripe.tax.mode` is `stripe_tax`. `stripe.tax.onCalculationError` set to `charge_untaxed` retries without tax. Guest quotes keep the catalog amount and return `taxTreatment`. Invoice-backed refunds add a credit note that references the refund. Checkout payments with no invoice refund the PaymentIntent only. When Stripe does not return the refunded tax, the stored tax is a proportional estimate and is marked estimated.
