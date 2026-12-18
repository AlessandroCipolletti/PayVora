# Next.js App Router host

Feature set: all

Payvora does not publish a Next package. Copy [host.snippet.ts](host.snippet.ts) to `app/payvora/[[...path]]/route.ts` and return the Web `Response` unchanged. Do not parse the webhook body first. `server.ts` is only the in-repo runner: it serves a catalog page and forwards every other path to the route.

```bash
PAYVORA_STRIPE_MODE=fake node --experimental-strip-types examples/next-app-router/server.ts --check
```

`--check` seeds the starter plan, credit package, and one-time price, reads them from the paywall, completes a plan Checkout, and then starts a credit-package Checkout. The webhook route rejects a bad signature. Replace the starter amounts before live charges. See [Next.js App Router](../../docs/guides/next-app-router.md).
