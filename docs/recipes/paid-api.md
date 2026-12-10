# Paid API

Feature set: paid-api

Choose `paid-api` before migrating. It installs catalog, guest-orders, and agent-payments, plus core. `examples/paid-api` runs with `all` through the test helper so the checked script keeps every channel. A host copy should set `features: 'paid-api'`.

`examples/paid-api` registers a service, freezes a quote, opens Checkout, completes the fake webhook, and reads the fulfilled result.

```bash
node --experimental-strip-types examples/paid-api/run.ts
```

The same order can later be paid with SPT or MPP. One open attempt blocks the other channels until it is paid, fails, or reconcile expires an `attempting` attempt with no PaymentIntent.
