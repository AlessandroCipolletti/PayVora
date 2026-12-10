# Testing

Host tests should use `payvora/testing` and `FakeStripe`. Do not call the Stripe network from CI.

Payvora's own suite verifies FakeStripe against Stripe test mode. The feature and method matrices are in [Stripe test mode](stripe-test-mode.md). A host can run that same suite against its own sandbox by following the host sandbox section there. That command is not part of `pnpm test` or `pnpm run ci`.

```ts
import { createTestPayvora } from 'payvora/testing'
```

`payvora test --scenario <name>` runs a named fake scenario on an ephemeral SQLite database. Names: `guest-checkout`, `spt`, `mpp`, `channel-conflict`, `credit-debit`.

`pnpm run recipes` runs those scenarios and the examples under `examples/`. Advertised recipes are listed in `payvora.integration.json`.
