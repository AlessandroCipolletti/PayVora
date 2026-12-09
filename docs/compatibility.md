# Compatibility

| Requirement | Support |
| --- | --- |
| Node | `>=22.13`, ESM |
| Package | `payvora`. No framework subpath packages |
| SQLite | `sqlite:` via optional `better-sqlite3`. `node:sqlite` is the fallback, and doctor warns when it is in use. File databases use WAL |
| Postgres | `postgres:` or `postgresql:` with optional `pg` |
| MySQL / MariaDB | `mysql:` or `mariadb:` with optional `mysql2` |
| Schema | Version 5. `payvora migrate` applies it. Import does not. `autoMigrate` defaults to false |
| Stripe modes | `fake` (tests and local), `test` (`sk_test_`), `live` |
| Live charges | Refused until `PAYVORA_LIVE_AUTHORIZED=true` |
| Channels | `checkout` by default. `spt` and `mpp` are opt-in. MPP needs a business profile id |
| Filevora | Not a dependency. A host may install both. Table prefixes differ |
| Hosted control plane | Unsupported |
| Live Stripe network claim | Unsupported. Tests use FakeStripe and a mocked Stripe HTTP client |
| Tax | Not calculated |

Public imports: `payvora/server`, `payvora/http`, `payvora/stripe`, `payvora/types`, `payvora/testing`, `payvora/manifest`, `payvora/buyer`, `payvora/mcp`.

`payvora inspect` reports `nest` when `@nestjs/common` or `@nestjs/core` is installed, otherwise `next`, `express`, `fastify`, `hono`, or `node`. Those frameworks are host code. Payvora does not publish Nest or Next packages.
