# Install

Payvora is an ESM package for Node `>=22.13`. The package name is `payvora`. There is no Payvora account.

```bash
pnpm add payvora
payvora init
payvora migrate
payvora doctor --json
```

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
