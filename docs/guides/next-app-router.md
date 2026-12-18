# Next.js App Router

Payvora does not publish a Next package. Add a catch-all route that returns the Web `Response` from `createPayvoraHandler`.

Use the Node.js runtime. In the route segment config, keep the webhook body raw. Do not call `request.json()` before the handler on `POST /internal/webhooks/stripe`.

`authenticate` maps the host session to `accountId`. A demo header is only for local fake mode.

[examples/next-app-router](../../examples/next-app-router) seeds the starter catalog and serves a page that lists plans, credit packages, and one-time prices. Copy [host.snippet.ts](../../examples/next-app-router/host.snippet.ts) into `app/payvora/[[...path]]/route.ts` and return the Web `Response` unchanged. `server.ts` is only the in-repo runner. `payvora init --recipe next --apply` writes the same seed and handler setup.

Replace starter amounts before live charges. The page is a catalog list, not a full paywall.
