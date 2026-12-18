# Configuration

Pass options to `createPayvora` or use environment variables via `configFromEnv`. The SDK does not load `.env` files. The repository `.env.example` lists every `PAYVORA_*` variable the SDK, the buyer CLI, and the test harness accept. `payvora init` writes that same set to `.env.payvora.example`.

| Variable | Role |
| --- | --- |
| `PAYVORA_DATABASE_URL` | Host database. `sqlite:`, `postgres:` / `postgresql:`, or `mysql:` / `mariadb:` |
| `PAYVORA_FEATURES` | Comma-separated feature ids or one preset: `all`, `credits-only`, `saas`, `saas-credits`, `paid-api`. The same value can be passed as `features` to `createPayvora`. `--features` replaces this variable |
| `PAYVORA_STRIPE_SECRET_KEY` | Merchant Stripe secret |
| `PAYVORA_STRIPE_WEBHOOK_SECRET` | Signing secret for `stripe-signature` |
| `PAYVORA_STRIPE_MODE` | `fake`, `test`, or `live` |
| `PAYVORA_STRIPE_API_VERSION` | Optional `YYYY-MM-DD.lettername` override. Default `2026-11-18.endive`. Empty and preview versions are rejected |
| `PAYVORA_STRIPE_BUSINESS_PROFILE_ID` | `profile_...` required for MPP |
| `PAYVORA_CHANNELS` | Comma-separated `checkout`, `spt`, `mpp` |
| `PAYVORA_VERIFIED_CHANNELS` | Channels this merchant has verified. Discovery only. |
| `PAYVORA_CURRENCY` | Default currency, lowercase. Default `usd` |
| `PAYVORA_LIVE_AUTHORIZED` | Must be `true` before live mode will charge or sync |
| `PAYVORA_PUBLIC_USAGE_ENDPOINT` | `true` or `false`. Default `false`. `GET /v1/powered-by` is mounted only when this is `true` |
| `PAYVORA_PUBLIC_USAGE_VERSION` | `major`, `exact`, or `none`. Default `major` |
| `PAYVORA_TAX_MODE` | `off` or `stripe_tax`. Default `off` |
| `PAYVORA_TAX_BEHAVIOR` | `inclusive` or `exclusive`. Required when mode is `stripe_tax` |
| `PAYVORA_TAX_CODE` | Optional product tax code matching `txcd_` plus digits |
| `PAYVORA_TAX_ON_ERROR` | `fail` or `charge_untaxed`. Default `fail` |
| `PAYVORA_RETENTION_AUTO_PRUNE` | `true` or `false`. The worker prunes operational rows only when this is `true` |
| `PAYVORA_RETENTION_WEBHOOK_INBOX_DAYS` | Handled webhook inbox retention. Default 30 |
| `PAYVORA_RETENTION_PUBLISHED_OUTBOX_DAYS` | Published outbox retention. Default 30 |
| `PAYVORA_RETENTION_EXPIRED_CHALLENGES_DAYS` | Expired challenge retention. Default 7 |
| `PAYVORA_RETENTION_SETTLED_RESERVATIONS_DAYS` | Settled reservation retention. Default 90 |
| `PAYVORA_RETENTION_BATCH_SIZE` | Rows deleted per batch. Default 1000 |

`publicUsageEndpoint` defaults to `{ enabled: false, version: 'major' }`. The same fields can be passed to `createPayvora`. When enabled, `GET /v1/powered-by` returns `{ "library": "payvora" }` and a `version` field. `major` is the major component of the package version. `exact` is the full version. `none` omits `version`. Publishing the exact version helps an attacker find installs with a known issue, which is why `major` is the default. The response contains no account, feature, or configuration data. An unknown version mode fails config validation.

`stripe.tax.mode` is `off` or `stripe_tax`. `stripe_tax` requires `defaultTaxBehavior` of `inclusive` or `exclusive`. `defaultTaxCode` is optional. `billingAddressCollection` is `auto` or `required` and defaults to `required`. `collectTaxIds` defaults to true. `onCalculationError` is `fail` or `charge_untaxed` and defaults to `fail`. `stripe.automaticTax` and `stripe.automaticTaxFallback` are rejected. `automaticTax: true` means `stripe.tax.mode` of `stripe_tax`. `automaticTaxFallback: true` means `onCalculationError` of `charge_untaxed`. Checkout sends `billingAddressCollection` and `collectTaxIds` from this block. The coverage, the reconcile flag, and the doctor checks are in [Tax](guides/tax.md).

Core webhook events are `checkout.session.completed`, `payment_intent.*`, `charge.dispute.*`, and `charge.refunded`. Enabled features add their own events. The combined list for each preset is in [Features](features.md#stripe-events-by-preset). `payvora features list --json` lists them. `payvora doctor` compares the endpoint whose URL ends with `/internal/webhooks/stripe`. Enable a feature later with `payvora features enable <id> --plan`, then `--apply`, and add that feature's events to the same endpoint. On a database that already has data, show `--plan` before `--apply`.

`RealStripe` retries a GET, and any request that already sends an `Idempotency-Key`, when Stripe returns 429 or 5xx or the connection fails. Any other 4xx is returned immediately. `Retry-After` is honored, up to 30 seconds. Otherwise the wait grows exponentially with jitter and stops at 2 seconds. A call is attempted at most 4 times.

`redactConfig` / `payvora.redactedConfig()` omit secret values. `allowNegativeCreditBalance` defaults to false. `blockDebitWhenInDebt` defaults to true. `retention.autoPruneInWorker` defaults to false. `payvora prune` deletes only handled webhooks, published outbox rows, expired challenges, and settled reservations. Ledger, payment, order, purchase, and audit rows stay.

Postgres needs the optional dependency `pg`. MySQL/MariaDB needs `mysql2`. If the matching driver is missing, opening that URL throws `STORAGE_DRIVER_MISSING`.

`quoteTtlSeconds` defaults to 900. Order access tokens are stored as SHA-256 hashes.
