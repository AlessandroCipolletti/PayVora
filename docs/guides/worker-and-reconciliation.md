# Worker and reconciliation

Async `defineService` fulfillment inserts a job when the order is paid. Handlers live in the process that registered them. The worker loads that module before it claims a job:

```bash
payvora worker run --once --register ./payvora.services.js
payvora worker run --register ./payvora.services.js
```

The module default-exports `async function register(payvora) { await payvora.registerService(...) }`. Without `--register`, the command exits and leaves the queue alone. `--once` claims a single job and exits. Without it, the process keeps claiming jobs and waits one second when the queue is empty. Stop it with SIGINT. Sync fulfillment does not need the worker.

`payvora reconcile` is a dry run. It also reports active subscriptions with automatic tax off, synced prices whose Stripe tax behavior is unspecified, and customers whose tax location is unrecognized. `payvora reconcile --apply` expires `attempting` Checkout attempts older than 15 minutes that have no PaymentIntent, retrieves a `processing` PaymentIntent and settles or releases it, applies due downgrades, and replaces those unspecified prices. It does not enable tax on an existing subscription. `--enable-tax-on-existing-subscriptions` is the only flag that does, and exclusive prices can change what existing customers pay. Account pack and subscription purchases in `processing` follow the same retrieval.

Run migrate before the worker. The worker does not migrate and does not print secrets.
