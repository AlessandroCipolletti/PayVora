# Paid API

Feature set: paid-api

A guest pays 500 minor units to echo a prompt. The script uses the fake Stripe port and exits after one fulfilled order.

```bash
pnpm --filter ./packages/payvora build
node --experimental-strip-types examples/paid-api/run.ts
```
