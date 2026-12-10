# Owner billing

Feature set: saas-credits

Choose `saas-credits` before migrating. It installs catalog, subscriptions, discounts, account-purchases, and credits, plus core. `examples/owner-billing` runs with `all` through the test helper so the checked debit stays 990. A host copy should set `features: 'saas-credits'`.

`examples/owner-billing` is the library path a host such as Boostrad or Paddle uses for subscriptions and credits. It upserts a plan, syncs it to the fake Stripe port, completes subscription Checkout, and debits credits. Portal and scheduled downgrades are the same server API; see `docs/guides/discounts-portal.md`.

```bash
node --experimental-strip-types examples/owner-billing/run.ts
```

The host still owns auth, the paywall, and feature gates. This recipe does not modify those applications.
