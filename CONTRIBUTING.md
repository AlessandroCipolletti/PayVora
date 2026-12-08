# Contributing

Run `pnpm run ci` before sending a change. Add or update a test in `packages/payvora/test/payvora.test.ts` when behavior changes, and update both capability manifests so they stay identical.

Do not weaken a payment assertion to make a test pass. Do not add live Stripe keys to the repository.
