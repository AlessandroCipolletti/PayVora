# Contributing

Run `pnpm run ci` before every commit (Husky does this). Run `pnpm run verify` before opening a pull request. Add or update a test in `packages/payvora/test/*.test.ts` when behavior changes, and update both capability manifests so they stay identical.

Do not weaken a payment assertion to make a test pass. Do not add live Stripe keys to the repository.

A production project is added by a pull request that includes every `productionUsage` field and leaves `lastVerified` null. The author is the owner, or the pull request links the owner's consent. See [ADR 0023](adr/0023-production-usage-evidence.md).
