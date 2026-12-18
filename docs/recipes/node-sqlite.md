# Node and SQLite

Feature set: all

Choose `all` for this recipe. The starter seed writes a plan, a pack, a one-time price, a top-up price, and a service. Show the tables and routes before migrating.

Copy [examples/node-minimal/host.snippet.ts](../../examples/node-minimal/host.snippet.ts). It mounts `expressMiddleware` from `payvora/http` on `node:http`, and the same middleware is what an Express app passes to `app.use` before `express.json()`. `server.ts` is only the in-repo runner. The host owns the process and the database file.

```bash
PAYVORA_DATABASE_URL=sqlite:./payvora.sqlite PAYVORA_STRIPE_MODE=fake node --experimental-strip-types examples/node-minimal/server.ts --check
```

`payvora migrate` creates `payvora_*` tables. Do not point this process at Filevora tables.
