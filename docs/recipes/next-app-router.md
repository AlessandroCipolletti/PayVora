# Next.js App Router recipe

Serve the catalog page and the Payvora routes from `examples/next-app-router`.

```bash
PAYVORA_STRIPE_MODE=fake node --experimental-strip-types examples/next-app-router/server.ts --check
```

The check seeds the starter catalog and reads the three product types from the page. Copy the route module into the App Router when you leave the example server. See [Next.js App Router](../guides/next-app-router.md).
