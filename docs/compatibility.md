# Compatibility

| Requirement | Support |
| --- | --- |
| Node | `>=22.13`, ESM |
| Package | `payvora`. No framework subpath packages |
| SQLite | `sqlite:` via optional `better-sqlite3`. `node:sqlite` is the fallback, and doctor warns when it is in use. File databases use WAL |
| Postgres | `postgres:` or `postgresql:` with optional `pg` |
| MySQL / MariaDB | `mysql:` or `mariadb:` with optional `mysql2` |
| Schema | One baseline per feature, including core. `payvora migrate` applies core and the configured features. `payvora migrate status` reports each feature baseline. Import does not migrate. `autoMigrate` defaults to false |
| Stripe API | Every request sends `Stripe-Version: 2026-11-18.endive`. `stripe.apiVersion` or `PAYVORA_STRIPE_API_VERSION` can replace it. Create the webhook endpoint at that version |
| Stripe modes | `fake` (tests and local), `test` (`sk_test_`), `live` |
| Live charges | Refused until `PAYVORA_LIVE_AUTHORIZED=true` |
| Channels | `checkout` by default. `spt` and `mpp` are opt-in. MPP needs a business profile id |
| Filevora | Not a dependency. A host may install both. Table prefixes differ |
| Hosted control plane | Unsupported |
| Stripe test-mode suite | `stripeTestModeSuite` is `tested`. Live mode and live MPP eligibility are not claimed. Read `stripeTestMode` with `tested` and `productionUsage` in [capabilities.json](agents/capabilities.json) |
| Tax | Payvora never computes tax. Stripe Tax runs only when `stripe.tax.mode` is `stripe_tax`. Quotes keep the catalog amount and return `taxTreatment`. SPT and MPP charges are not taxed. Managed Payments is unsupported. See [Tax](guides/tax.md) |

Public imports: `payvora/server`, `payvora/http`, `payvora/stripe`, `payvora/types`, `payvora/testing`, `payvora/manifest`, `payvora/buyer`, `payvora/mcp`.

`payvora inspect` reports `nest` when `@nestjs/common` or `@nestjs/core` is installed, otherwise `next`, `express`, `fastify`, `hono`, or `node`. Those frameworks are host code. Express uses `expressMiddleware` from `payvora/http`. Payvora does not publish Nest or Next packages.
