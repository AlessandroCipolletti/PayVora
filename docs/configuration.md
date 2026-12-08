# Configuration

Pass options to `createPayvora` or use environment variables via `configFromEnv`. The SDK does not load `.env` files.

| Variable | Role |
| --- | --- |
| `PAYVORA_DATABASE_URL` | Host database. `sqlite:`, `postgres:` / `postgresql:`, or `mysql:` / `mariadb:` |
| `PAYVORA_STRIPE_SECRET_KEY` | Merchant Stripe secret |
| `PAYVORA_STRIPE_WEBHOOK_SECRET` | Signing secret for `stripe-signature` |
| `PAYVORA_STRIPE_MODE` | `fake`, `test`, or `live` |
| `PAYVORA_STRIPE_BUSINESS_PROFILE_ID` | `profile_...` required for MPP |
| `PAYVORA_CHANNELS` | Comma-separated `checkout`, `spt`, `mpp` |
| `PAYVORA_VERIFIED_CHANNELS` | Channels this merchant has verified. Discovery only. |
| `PAYVORA_CURRENCY` | Default currency, lowercase. Default `usd` |
| `PAYVORA_LIVE_AUTHORIZED` | Must be `true` before live mode will charge or sync |

`redactConfig` / `payvora.redactedConfig()` omit secret values.

Postgres needs the optional dependency `pg`. MySQL/MariaDB needs `mysql2`. If the matching driver is missing, opening that URL throws `STORAGE_DRIVER_MISSING`.

`quoteTtlSeconds` defaults to 900. Order access tokens are stored as SHA-256 hashes.
