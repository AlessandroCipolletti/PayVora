# MCP Checkout

Feature set: paid-api

Choose `paid-api` before migrating. MCP pay is guest-order Checkout. `examples/mcp-checkout` runs with that set.

Copy [examples/mcp-checkout/host.snippet.ts](../../examples/mcp-checkout/host.snippet.ts). `run.ts` is only the in-repo runner. It calls `pay_order` and receives a Checkout URL. The tool schema does not accept a shared payment token or a Payment credential.

```bash
node --experimental-strip-types examples/mcp-checkout/run.ts
PAYVORA_DATABASE_URL=sqlite:./payvora.sqlite PAYVORA_STRIPE_MODE=fake payvora mcp
```

`payvora mcp` speaks JSON-RPC on stdin and stdout. `pay_order` returns a Checkout URL and rejects payment credentials. Abandoned Checkout attempts expire through `payvora reconcile --apply` after 15 minutes when they have no PaymentIntent. An unpaid guest order can also be canceled with the order access token.
