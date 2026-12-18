# Next.js App Router recipe

Feature set: all

Choose `all` for this recipe. The starter seed writes a plan, a pack, a one-time price, a top-up price, and a service. Show the tables and routes before migrating.

Copy [examples/next-app-router/host.snippet.ts](../../examples/next-app-router/host.snippet.ts) into the App Router. `server.ts` is only the in-repo runner. It serves the catalog page and the Payvora routes.

```bash
PAYVORA_STRIPE_MODE=fake node --experimental-strip-types examples/next-app-router/server.ts --check
```

The check seeds the starter catalog and reads the three product types from the page. Copy `host.snippet.ts` into the App Router when you leave the example server. See [Next.js App Router](../guides/next-app-router.md).
