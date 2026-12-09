# Storage and migrations

`PAYVORA_DATABASE_URL` selects the database. `sqlite:` uses a file or `sqlite::memory:`. `postgres:` and `postgresql:` need the optional `pg` package. `mysql:` and `mariadb:` need the optional `mysql2` package.

`payvora migrate` creates and updates `payvora_*` tables. The current required version is 19. Schema 19 adds optional seat quantities and recurring add-ons. Schema 18 adds opt-in annual monthly credit drips. Schema 17 adds opt-in credit debt. Schema 16 adds credit reservations. Schema 15 adds opt-in credit voucher and access-code batches. Schema 14 adds opt-in versioned immutable catalogs. Schema 13 adds native trials and card-required SetupIntent trials. Schema 12 adds private plans, flexible intervals, custom contracts, manual plans, and account blocks. Schema 11 stores plan overage mode, Billing Meter ids, overage prices, and each account's unbilled metered credits. Schema 10 records refunded and disputed amounts, optional reporting-currency totals, and discount duration, plan limits, and one-time applicability. Schema 9 adds credit lots, usage milestones, rollover policy, and spending limits. Schema 8 adds pause windows, cancel reasons, save-offer cooldowns, and `payvora_upgrade_attempts`. `payvora migrate status` compares the applied version with that requirement. `payvora migrate plan` prints whether apply is needed. Importing the package does not migrate. `autoMigrate` defaults to false.

Host tables stay outside the `payvora_` prefix. Store `planId`, `packageId`, and `oneTimePriceId` on the host's own rows. Payvora does not list host products.

A Filevora install can share the same database URL. Its tables use a different prefix. Do not point a Payvora migration at another product's schema.
