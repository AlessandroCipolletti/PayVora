# 0021. Tax scope

Checked on 10 December 2026.

## Decision

Payvora never computes tax. Tax is delegated to Stripe Tax on every path Stripe supports. Payvora does not send `managed_payments`.

| Flow | Result |
| --- | --- |
| Checkout for a subscription, a credit pack, a one-time price, or a guest order | Supported |
| Renewals, upgrades, and scheduled downgrades | Supported |
| Off-session credit packs, auto top-up, and trial conversion | Supported when the customer location is known |
| Custom contracts, card and bank transfer | Supported |
| Metered overage, through the subscription | Supported |
| An SPT or MPP charge, including a guest order or a credit pack | Unsupported. The amount is final |
| The first subscription period paid with SPT or MPP | Unsupported. Later renewals are supported |
| Managed Payments | Unsupported |

`stripe.tax.mode` of `off` sends no automatic tax. `stripe_tax` sends it on the supported paths above. Quotes keep the catalog amount and name the treatment. Payvora stores the Stripe breakdown after the charge. It does not estimate tax on a quote.

An existing subscription gains automatic tax only through `payvora reconcile --enable-tax-on-existing-subscriptions`. Exclusive prices can change what existing customers pay. `reconcile --apply` replaces unspecified prices and does not enable tax on those subscriptions.

## Re-evaluate when

- Shared payment token tax becomes generally available.
- Managed Payments for Invoicing becomes generally available.

Managed Payments is generally available for Checkout and Payment Links (changelog 22 April 2026). Invoicing and migrating existing Billing subscriptions are still private preview, with invoicing aimed at Q1 2027. This was checked on 10 December 2026.

This replaces the sentence in 0009 that left automatic tax off until `stripe.automaticTax` was true. That key is rejected.

## Consequences

Doctor warns when SPT or MPP is enabled and tax mode is `stripe_tax`. The warning does not reject the configuration. A host that needs tax on an agent or machine payment uses Checkout, or prices and collects tax outside Payvora.

See [Tax](../docs/guides/tax.md).
