# Buyer HTTP

Feature set: paid-api

Choose `paid-api` before migrating. The buyer HTTP API reads guest orders. `examples/buyer-http` runs with `all` through the test helper. A host copy should set `features: 'paid-api'`.

`examples/buyer-http` uses `payvora/buyer` against the merchant handler. `payvora buy` is the same client from the command line.

```bash
node --experimental-strip-types examples/buyer-http/run.ts
payvora buy services --base-url https://merchant.example
```

The buyer CLI talks to a merchant HTTP API. Owner Checkout, the portal, and admin routes stay on host-authenticated calls. Do not put access tokens or payment credentials in MCP tool arguments.
