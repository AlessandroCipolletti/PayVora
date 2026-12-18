# Paid API

Feature set: paid-api

Choose `paid-api` before migrating. It installs catalog, guest-orders, and agent-payments, plus core. `examples/paid-api` runs with that set.

Copy [examples/paid-api/host.snippet.ts](../../examples/paid-api/host.snippet.ts). `run.ts` is only the in-repo runner. It registers a service, freezes a quote, opens Checkout, completes the fake webhook, and reads the fulfilled result.

```bash
node --experimental-strip-types examples/paid-api/run.ts
```

The same order can later be paid with SPT or MPP. One open attempt blocks the other channels until it is paid, fails, or reconcile expires an `attempting` attempt with no PaymentIntent.
