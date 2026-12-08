# Testing

Host tests should use `payvora/testing` and `FakeStripe`. Do not call the Stripe network from CI.

```ts
import { createTestPayvora } from 'payvora/testing'
```

`payvora test --scenario <name>` runs a named fake scenario on an ephemeral SQLite database. Names: `guest-checkout`, `spt`, `mpp`, `channel-conflict`, `credit-debit`.

`pnpm run recipes` runs those scenarios and the examples under `examples/`. Advertised recipes are listed in `payvora.integration.json`.
