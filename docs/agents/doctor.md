# Doctor

`payvora doctor --json` checks migrations, the Stripe key, the webhook secret, the live-mode gate, and the pinned Stripe API version. It also lists configured channels, pending and dead-letter outbox counts, and returns a redacted config summary. A stored webhook whose `api_version` differs from that pin is a warning (`STRIPE_WEBHOOK_VERSION_MISMATCH`). The event is still handled. On SQLite, `better-sqlite3` passes the driver check. `node:sqlite` is a warning (`SQLITE_DRIVER_FALLBACK`). File databases use WAL.

If `mpp` is enabled without `PAYVORA_STRIPE_BUSINESS_PROFILE_ID`, the business-profile check is a warning. The command still exits 0 when every failing check passed. A missing migration or an unauthorized live mode exits 1.

When `stripe.tax.mode` is `stripe_tax`, doctor adds warnings that stay ok. `TAX_SETTINGS_INACTIVE` means Stripe Tax is not active. `TAX_HEAD_OFFICE_MISSING` means the head office address is missing. `TAX_REGISTRATION_MISSING` means no active registration exists. `TAX_BEHAVIOR_MISSING` means `defaultTaxBehavior` is missing. `TAX_PRICE_UNSPECIFIED` means a synced price is `unspecified`; run `payvora reconcile --apply`. `TAX_UNTAXED_CHARGE` means an untaxed charge exists in the last 30 days. `TAX_MACHINE_CHARGE_UNTAXED` means `spt` or `mpp` is enabled, so those charges, including guest orders, credit packs, and first subscription periods, are not taxed. Use Checkout, or collect tax outside Payvora. Fake mode reads these through FakeStripe.

`payvora config validate --json` checks the environment against the config rules without printing secrets. `payvora migrate plan` lists feature baselines that still need apply. `payvora migrate status` reports each feature baseline. Doctor fails when a feature baseline is missing.
