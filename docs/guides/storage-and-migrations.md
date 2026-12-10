# Storage and migrations

`PAYVORA_DATABASE_URL` selects the database. `sqlite:` uses a file or `sqlite::memory:`. Payvora opens SQLite with optional `better-sqlite3`. If that package cannot be loaded, it uses Node's `node:sqlite` and `payvora doctor` warns. File databases set `journal_mode = WAL`. Memory databases do not. `storage.sqlite` can be `better-sqlite3` or `node:sqlite` when a host needs to choose. `postgres:` and `postgresql:` need the optional `pg` package. `mysql:` and `mariadb:` need the optional `mysql2` package.

`payvora migrate` applies one baseline per configured feature, in dependency order, and is safe to run again. Core always migrates. Until feature selection is configured, that set is every feature, so a fresh database still receives the full schema. After a set is chosen, only core and that set are migrated. A later feature is added with `payvora features enable <id> --plan`, then `--apply`. See [Features](../features.md). Core keeps the shared tables and their current columns, including columns that belong to optional features. `payvora migrate status` reports each feature baseline. `payvora migrate plan` lists baselines that still need apply. A database already at the previous global schema is adopted: the new bookkeeping tables are added, each existing feature is marked migrated, and stored rows stay as they are. Importing the package does not migrate. `autoMigrate` defaults to false.

Host tables stay outside the `payvora_` prefix. Store `planId`, `packageId`, and `oneTimePriceId` on the host's own rows. Payvora does not list host products.

A Filevora install can share the same database URL. Its tables use a different prefix. Do not point a Payvora migration at another product's schema.
