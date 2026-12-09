# Doctor

`payvora doctor --json` checks migrations, the Stripe key, the webhook secret, the live-mode gate, and the pinned Stripe API version. It also lists configured channels, pending and dead-letter outbox counts, and returns a redacted config summary. A stored webhook whose `api_version` differs from that pin is a warning (`STRIPE_WEBHOOK_VERSION_MISMATCH`). The event is still handled. On SQLite, `better-sqlite3` passes the driver check. `node:sqlite` is a warning (`SQLITE_DRIVER_FALLBACK`). File databases use WAL.

If `mpp` is enabled without `PAYVORA_STRIPE_BUSINESS_PROFILE_ID`, the business-profile check is a warning. The command still exits 0 when every failing check passed. A missing migration or an unauthorized live mode exits 1.

`payvora config validate --json` checks the environment against the config rules without printing secrets. `payvora migrate plan` says whether `payvora migrate` is still required. `payvora migrate status` reports the schema version. The required version is 20.
