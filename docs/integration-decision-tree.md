# Integration decision tree

Choose the preset in [Features](features.md) before this tree and before the first migrate. Do not enable `all` unless the user asks. `saas`, `credits-only`, and `saas-credits` do not include shared payment tokens, MPP, credit drips, clawback, or catalog cohorts. `paid-api` includes the agent payment channels and does not include drips, clawback, or cohorts. Pages that say `Feature set: all` are full-surface demos. Do not copy that set.

Start at [Quickstart](quickstart.md) when the app is new and the preset is `all`. Start at [Host integration](agents/host-integration.md) when the app already has a database and users. For any smaller preset, follow the recipe named in [Features](features.md) and skip the quickstart.

1. **The app already has users.** Pass the host database URL. `authenticate` returns that app's `accountId`. Store Payvora ids on the host product row. See [Existing application](guides/existing-application.md) and [Cutover](agents/cutover-checklist.md).
2. **The server is Nest.** Copy [examples/nestjs/host.snippet.ts](../examples/nestjs/host.snippet.ts). `payvora init --preset <name> --recipe nest` writes the same mount. Payvora does not ship a Nest module. Pass the webhook bytes through unparsed.
3. **The server is Next.js App Router.** Copy [examples/next-app-router/host.snippet.ts](../examples/next-app-router/host.snippet.ts) into `app/payvora/[[...path]]/route.ts`. Keep the webhook body raw and return the Web `Response` unchanged. `payvora init --preset <name> --recipe next` writes that note.
4. **The server is Express or another Node HTTP stack.** Use `expressMiddleware` from `payvora/http` for Express and for `node:http`. Mount it before any JSON parser. Copy [examples/node-minimal/host.snippet.ts](../examples/node-minimal/host.snippet.ts). `payvora init` exports `middleware` for Express and for the node recipe. Fastify and Hono still build the Web `Request` in the host.
5. **A signed-in person buys a plan, a pack, or spends credits.** Follow [Owner billing](recipes/owner-billing.md). Debit from host code with `credits.tryDebit`. Portal, discounts, and plan changes stay on the owner session.
6. **A guest buys a one-time price or a service.** Follow [Guest orders](guides/guest-orders.md) and [Buyer](agents/buyer.md). Persist the access token. It does not expire.
7. **A coding agent should pay.** Use `payvora mcp`. `pay_order` returns a Checkout URL. Do not pass card data, a shared payment token, or a Payment credential.
8. **The host wants a machine charge without Checkout.** Add `spt` or `mpp` to `channels` only after the Stripe account is ready. MPP also needs a business profile. The first subscription period can be charged this way. Renewals stay on Stripe invoices.
9. **Async fulfillment.** Register the handler in-process, or run `payvora worker run --register <module>`. The module must call `registerService` before any job is claimed.

Stop when the request is crypto, a marketplace Connect payout, a hosted Payvora account, or a live Stripe network claim. Those stay unsupported. Payvora never computes tax. If the user needs tax collected on an agent or machine payment, Payvora does not cover that path. Checkout, or pricing outside Payvora, are the options. Do not publish the package. Do not import Filevora from Payvora.
