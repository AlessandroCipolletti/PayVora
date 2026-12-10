# Releasing

Publishing is a maintainer action. Agents must not run `npm publish` or `pnpm publish`.

Before a human release:

1. Update `CHANGELOG.md` and the package version.
2. Run `pnpm run ci` and `pnpm run recipes`.
3. Confirm `docs/agents/capabilities.json` matches `packages/payvora/capabilities.json` and that `tested` features are covered by the suite. Confirm `packages/payvora/payvora.integration.json` and `packages/payvora/schemas/` match the repository copies. The `files` list ships those with `capabilities.json`.
4. Optional: publish with npm provenance from the maintainer account.
5. At version 1.0, set `maintenance.status` to `active` in both capability manifests.

Live Stripe network behavior is not part of the release claim. Production evidence in `productionUsage` does not replace `tested`.
