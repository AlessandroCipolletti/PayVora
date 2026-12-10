# Node host

Feature set: all

Build the package (`pnpm --filter ./packages/payvora build`), then:

```bash
PAYVORA_DATABASE_URL=sqlite:./payvora.sqlite PAYVORA_STRIPE_MODE=fake node --experimental-strip-types examples/node-minimal/server.ts --listen
```

`GET /health` and `GET /v1/plans` are served on port 8787. The demo authenticator always returns `acct_demo` as owner. Replace it with the host session.
