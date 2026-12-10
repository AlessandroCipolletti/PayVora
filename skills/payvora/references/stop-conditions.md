# Stop conditions

Stop and tell the user when the request needs any of these:

- A Payvora-hosted account, cloud, or control plane
- Crypto, stablecoin, or a payer wallet
- Marketplace Connect payouts
- Checkout and off-session invoices send Stripe Automatic Tax only when `stripe.tax.mode` is `stripe_tax`. `stripe.tax.onCalculationError` set to `charge_untaxed` retries without tax. Guest quote tax stays zero. Payvora is not a tax product.
- A claim that live Stripe or live MPP was tested. `liveStripeNetwork` is `unsupported`
- Publishing `payvora`. That is a maintainer action
- Importing Filevora from Payvora, or adding a Filevora dependency to this package
- A Nest or Next npm subpath
- Putting a card number, shared payment token, or Payment credential in MCP arguments
- Enabling live Checkout, SPT, or MPP while `PAYVORA_LIVE_AUTHORIZED` is unset
- Advertising SPT or MPP as live when the channel or business profile is missing

Guest cancel of an unpaid order is supported. Do not refuse that. A processing payment cannot be canceled.

Do not migrate on import. Do not seed the starter catalog on migrate. Seed only from `catalog seed --starter`, `init --apply`, or an explicit `seedStarterCatalog` call.
