# Express and Nest

Payvora does not publish Express or Nest packages. Mount `createPayvoraHandler` and pass a Web `Request`.

Express: read `req` into a buffer, build `new Request(url, { method, headers, body })`, call the handler, and copy the status, headers, and bytes back to `res`. Do this for every Payvora path, including the webhook.

Nest: do the same inside one controller method. Turn off the JSON body parser for `POST /internal/webhooks/stripe` so the signature is checked against the original bytes. `authenticate` reads the host session and returns `{ accountId, isOwner, isAdmin }`. Do not trust `accountId` from the JSON body.

The runnable example is [examples/nestjs](../../examples/nestjs). `payvora inspect` reports `nest` when `@nestjs/common` or `@nestjs/core` is installed. `payvora init --recipe nest --apply` writes a host file that migrates, seeds the starter catalog, and exports the handler.

Plans, credit packages, and one-time prices are served by that same handler. A credit package Checkout still requires an active renewing subscription.
