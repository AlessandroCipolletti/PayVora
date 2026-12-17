# Install

Choose the preset before these commands. `payvora init` with no `--preset` writes `all`, and the first migrate creates the tables for that set. Disabling a feature later never drops a table. Do not enable `all` unless the user asks. Monthly plans use `saas`. Prepaid credits use `credits-only` or `saas-credits`. A guest or agent call uses `paid-api`. Show the tables and routes from `payvora features list --json` before migrating. On a database that already has data, show `payvora features enable <id> --plan` before `--apply`. The registry is [Features](../features.md).

Payvora is an ESM package for Node `>=22.13`. The package name is `payvora`. There is no Payvora account.

```bash
pnpm add payvora
payvora features list --json
payvora init --preset saas-credits
payvora migrate
payvora doctor --json
```

Replace `saas-credits` with the preset that matches the product. `payvora inspect` can suggest `all` when the host files do not name a product yet. That suggestion means the choice is still open.

Imports:

- `payvora/server`
- `payvora/http`
- `payvora/stripe`
- `payvora/types` — config, errors, domain events, and the row results in [Typed results](types.md)
- `payvora/testing`
- `payvora/manifest`
- `payvora/buyer`
- `payvora/mcp`

Set `PAYVORA_DATABASE_URL` to `sqlite:`, `postgres:` / `postgresql:`, or `mysql:` / `mariadb:`. Optional drivers are `pg` and `mysql2`. `payvora migrate` creates `payvora_*` tables. Do not migrate on import.

Filevora is a separate package. Do not add it as a Payvora dependency. A host may install both. See [coexistence](coexistence-filevora.md).
