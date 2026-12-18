# Paid API

Feature set: paid-api

Copy [host.snippet.ts](host.snippet.ts) into the host. It imports `payvora/testing`. `run.ts` is only the in-repo runner. A guest pays 500 minor units to echo a prompt. The script uses the fake Stripe port and exits after one fulfilled order.

```bash
pnpm --filter ./packages/payvora build
node --experimental-strip-types examples/paid-api/run.ts
```
