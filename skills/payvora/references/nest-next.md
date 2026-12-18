# Nest and Next

Payvora does not publish `@payvora/nest` or a Next package. The host copies the HTTP adapter.

- Express and `node:http`: copy `examples/node-minimal/host.snippet.ts`. Mount `expressMiddleware` from `payvora/http` before `express.json()`. `examples/node-minimal/server.ts` is only the in-repo runner.
- Nest: copy `examples/nestjs/host.snippet.ts`. `payvora init --recipe nest`. Put `createPayvoraHandler` behind a controller. Pass the webhook bytes through unparsed. Do not use `expressMiddleware`.
- Next.js App Router: copy `examples/next-app-router/host.snippet.ts` to `app/payvora/[[...path]]/route.ts`. Return the Web `Response` unchanged. `payvora init --recipe next`.
- `payvora inspect` reports `nest` when `@nestjs/common` or `@nestjs/core` is present, even if `next` is also installed.

Both examples seed the starter catalog in fake mode, complete a plan Checkout, and then start a credit-package Checkout. A pack is not buyable until that plan is active.

`payvora worker run --register ./payvora.services.js` is the same for every framework. The register module calls `registerService` before the worker claims a job.
