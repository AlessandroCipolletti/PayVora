# Storage and migrations

`PAYVORA_DATABASE_URL` selects the database. `sqlite:` uses a file or `sqlite::memory:`. Payvora opens SQLite with optional `better-sqlite3`. If that package cannot be loaded, it uses Node's `node:sqlite` and `payvora doctor` warns. File databases set `journal_mode = WAL`. Memory databases do not. `storage.sqlite` can be `better-sqlite3` or `node:sqlite` when a host needs to choose. `postgres:` and `postgresql:` need the optional `pg` package. `mysql:` and `mariadb:` need the optional `mysql2` package.

`payvora migrate` creates every `payvora_*` table in one step. The current required version is 3. A database that already has the price tax columns gains the nullable tax breakdown columns on payment logs, orders, and purchases. A fresh migrate creates the full schema, including those columns. `payvora migrate status` compares the applied version with that requirement. `payvora migrate plan` prints whether apply is needed. Importing the package does not migrate. `autoMigrate` defaults to false.

Host tables stay outside the `payvora_` prefix. Store `planId`, `packageId`, and `oneTimePriceId` on the host's own rows. Payvora does not list host products.

A Filevora install can share the same database URL. Its tables use a different prefix. Do not point a Payvora migration at another product's schema.
