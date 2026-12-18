# Express and Nest

Payvora does not publish Express or Nest packages. Mount `createPayvoraHandler` from `payvora/http`.

Express: call `expressMiddleware(handler)` from `payvora/http` and mount that middleware with `app.use` before `express.json()` on the Payvora paths. It reads the raw request stream, including `POST /internal/webhooks/stripe`. Copy [examples/node-minimal/host.snippet.ts](../../examples/node-minimal/host.snippet.ts). `examples/node-minimal/server.ts` is only the in-repo runner.

Nest: copy the raw request bytes into a Web `Request` inside one controller method, then return `handle(request)`. Turn off the JSON body parser for `POST /internal/webhooks/stripe` so the signature is checked against the original bytes. Copy [examples/nestjs/host.snippet.ts](../../examples/nestjs/host.snippet.ts). `authenticate` reads the host session and returns `{ accountId, isOwner, isAdmin }`. Do not trust `accountId` from the JSON body. Do not mount `expressMiddleware` inside Nest.

The runnable Nest example is [examples/nestjs](../../examples/nestjs). `payvora inspect` reports `nest` when `@nestjs/common` or `@nestjs/core` is installed. `payvora init --recipe nest --apply` writes a host file that migrates, seeds the starter catalog, and exports the handler. When the host depends on Express, `payvora init --apply` exports `middleware` from `expressMiddleware`.

Plans, credit packages, and one-time prices are served by that same handler. A credit package Checkout still requires an active renewing subscription.
