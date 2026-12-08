# Releasing

Publishing is a maintainer action. Agents must not run `npm publish` or `pnpm publish`.

Before a human release:

1. Update `CHANGELOG.md` and the package version.
2. Run `pnpm run ci` and `pnpm run recipes`.
3. Confirm `docs/agents/capabilities.json` matches `packages/payvora/capabilities.json` and that `tested` features are covered by the suite.
4. Optional: publish with npm provenance from the maintainer account.

Live Stripe network behavior is not part of the release claim.
