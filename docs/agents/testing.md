# Testing

Three suites cover Payvora. A host test is not one of them.

Host tests should use `payvora/testing` and `FakeStripe`. Do not call the Stripe network from a host CI job.

`pnpm test` is the local suite. It uses FakeStripe and SQLite, and it does not call Stripe. Postgres and MySQL queries in that suite run only when `PAYVORA_POSTGRES_URL` or `PAYVORA_MYSQL_URL` is set. A missing URL skips those cases. `PAYVORA_REQUIRE_EXTERNAL_DB=1` makes a missing URL fail the run.

The database job in `.github/workflows/ci.yml` runs `pnpm test` monthly and on workflow dispatch, with Postgres and MySQL service containers and `PAYVORA_REQUIRE_EXTERNAL_DB=1`. Pull requests do not start those databases. `docker compose -f docker-compose.test.yml up -d` starts the same engines locally.

`pnpm run test:stripe` compares FakeStripe with Stripe test mode. It is not part of `pnpm test` or `pnpm run ci`. It does not include live mode or machine payments. The machine-payments scenario stays skipped because Stripe does not document a test-mode challenge and receipt. The feature and method matrices are in [Stripe test mode](stripe-test-mode.md). A host can run that same suite against its own sandbox by following the host sandbox section there.

```ts
import { createTestPayvora } from 'payvora/testing'
```

`payvora test --scenario <name>` runs a named fake scenario on an ephemeral SQLite database. Names: `guest-checkout`, `spt`, `mpp`, `channel-conflict`, `credit-debit`.

`pnpm run recipes` runs those scenarios and the examples under `examples/`. Advertised recipes are listed in `payvora.integration.json`.
