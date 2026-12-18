# Nest host

Feature set: all

Payvora does not publish a Nest package. Copy [host.snippet.ts](host.snippet.ts) into the host. It imports `payvora/server` and `payvora/http`. `main.ts` is only the in-repo runner. A Nest controller copies the raw body into a Web `Request` and calls `handle(request)`. Do not use `expressMiddleware` here.

Build the package, then:

```bash
PAYVORA_STRIPE_MODE=fake node --experimental-strip-types examples/nestjs/main.ts --check
```

`--check` migrates, seeds the starter plan, credit package, and one-time price, buys a one-time quote, completes the plan Checkout webhook, and then starts a credit-package Checkout. The webhook route receives the raw body and rejects a bad signature.

In a Nest app, disable body parsing on `POST /internal/webhooks/stripe` and copy the Node request bytes into `new Request` before `handle(request)`. Map the host session in `authenticate`. Replace the starter amounts before live charges. See [Express and Nest](../../docs/guides/express-nest.md).
