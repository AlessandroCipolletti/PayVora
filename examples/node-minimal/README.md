# Node host

Feature set: all

Copy [host.snippet.ts](host.snippet.ts) into the host. It imports `payvora/server` and `payvora/http` and mounts `expressMiddleware`. `server.ts` is only the in-repo runner. An Express app calls `app.use(middleware)` before `express.json()`.

Build the package (`pnpm --filter ./packages/payvora build`), then:

```bash
PAYVORA_DATABASE_URL=sqlite:./payvora.sqlite PAYVORA_STRIPE_MODE=fake node --experimental-strip-types examples/node-minimal/server.ts --listen
```

`GET /health` and `GET /v1/plans` are served on port 8787. The demo authenticator always returns `acct_demo` as owner. Replace it with the host session.
