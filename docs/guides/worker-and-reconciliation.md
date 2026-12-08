# Worker and reconciliation

Async `defineService` fulfillment inserts a job when the order is paid. Handlers live in the process that registered them. The worker loads that module before it claims a job:

```bash
payvora worker run --once --register ./payvora.services.js
payvora worker run --register ./payvora.services.js
```

The module default-exports `async function register(payvora) { await payvora.registerService(...) }`. Without `--register`, the command exits and leaves the queue alone. `--once` claims a single job and exits. Without it, the process keeps claiming jobs and waits one second when the queue is empty. Stop it with SIGINT. Sync fulfillment does not need the worker.

`payvora reconcile` is a dry run. `payvora reconcile --apply` expires `attempting` Checkout attempts older than 15 minutes that have no PaymentIntent, retrieves a `processing` PaymentIntent and settles or releases it, and applies due downgrades. Account pack and subscription purchases in `processing` follow the same retrieval.

Run migrate before the worker. The worker does not migrate and does not print secrets.
