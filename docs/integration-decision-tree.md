# Integration decision tree

Start at [Quickstart](quickstart.md) when the app is new. Start at [Host integration](agents/host-integration.md) when the app already has a database and users.

1. **The app already has users.** Pass the host database URL. `authenticate` returns that app's `accountId`. Store Payvora ids on the host product row. See [Existing application](guides/existing-application.md) and [Cutover](agents/cutover-checklist.md).
2. **The server is Nest.** Copy [examples/nestjs](../examples/nestjs/README.md). `payvora init --recipe nest` writes the same mount. Payvora does not ship a Nest module.
3. **The server is Next.js App Router.** Copy [examples/next-app-router](../examples/next-app-router/README.md) into `app/payvora/[[...path]]/route.ts`. Keep the webhook body raw. `payvora init --recipe next` writes that note.
4. **The server is another Node HTTP stack.** Use `createPayvoraHandler` from `payvora/http`. `payvora init --recipe node` writes that example.
5. **A signed-in person buys a plan, a pack, or spends credits.** Follow [Owner billing](recipes/owner-billing.md). Debit from host code with `credits.tryDebit`. Portal, discounts, and plan changes stay on the owner session.
6. **A guest buys a one-time price or a service.** Follow [Guest orders](guides/guest-orders.md) and [Buyer](agents/buyer.md). Persist the access token. It does not expire.
7. **A coding agent should pay.** Use `payvora mcp`. `pay_order` returns a Checkout URL. Do not pass card data, a shared payment token, or a Payment credential.
8. **The host wants a machine charge without Checkout.** Add `spt` or `mpp` to `channels` only after the Stripe account is ready. MPP also needs a business profile. The first subscription period can be charged this way. Renewals stay on Stripe invoices.
9. **Async fulfillment.** Register the handler in-process, or run `payvora worker run --register <module>`. The module must call `registerService` before any job is claimed.

Stop when the request is crypto, a marketplace Connect payout, a hosted Payvora account, or a live Stripe network claim. Those stay unsupported. Checkout and off-session invoices send Stripe Automatic Tax only when `stripe.tax.mode` is `stripe_tax`. `stripe.tax.onCalculationError` set to `charge_untaxed` retries without tax. Guest quote tax stays zero. Do not publish the package. Do not import Filevora from Payvora.
