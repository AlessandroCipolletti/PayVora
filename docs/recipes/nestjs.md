# Nest recipe

Feature set: all

Choose `all` for this recipe. The starter seed writes a plan, a pack, a one-time price, a top-up price, and a service. Show the tables and routes before migrating.

Mount the handler from `examples/nestjs`. The host owns the Nest session. Payvora owns prices, credits, and Stripe.

```bash
PAYVORA_STRIPE_MODE=fake node --experimental-strip-types examples/nestjs/main.ts --check
```

The check seeds a plan, a credit package, and a one-time price, then opens a guest quote and a plan Checkout session. See [Express and Nest](../guides/express-nest.md).
