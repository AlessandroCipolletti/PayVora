# Paid API

`examples/paid-api` registers a service, freezes a quote, opens Checkout, completes the fake webhook, and reads the fulfilled result.

```bash
node --experimental-strip-types examples/paid-api/run.ts
```

The same order can later be paid with SPT or MPP. One open attempt blocks the other channels until it is paid, fails, or reconcile expires an `attempting` attempt with no PaymentIntent.
