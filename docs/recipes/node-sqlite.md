# Node and SQLite

Mount the HTTP adapter from `examples/node-minimal`. The host owns the process and the database file.

```bash
PAYVORA_DATABASE_URL=sqlite:./payvora.sqlite PAYVORA_STRIPE_MODE=fake node --experimental-strip-types examples/node-minimal/server.ts --check
```

`payvora migrate` creates `payvora_*` tables. Do not point this process at Filevora tables.
