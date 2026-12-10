# Next.js App Router host

Feature set: all

Payvora does not publish a Next package. Copy `route.ts` to `app/payvora/[[...path]]/route.ts` and keep the webhook body raw. `server.ts` is the local stand-in: it serves a catalog page and forwards every other path to that route.

```bash
PAYVORA_STRIPE_MODE=fake node --experimental-strip-types examples/next-app-router/server.ts --check
```

`--check` seeds the starter plan, credit package, and one-time price, reads them from the paywall, completes a plan Checkout, and then starts a credit-package Checkout. The webhook route rejects a bad signature. Replace the starter amounts before live charges. See [Next.js App Router](../../docs/guides/next-app-router.md).
