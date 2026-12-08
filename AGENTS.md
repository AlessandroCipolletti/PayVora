# Agents working in this repository

Payvora is the public payment SDK. Do not add a hosted control plane, Payvora accounts, or a required cloud. `hostedControlPlane` stays `unsupported`.

This file is for changing the SDK. An agent integrating Payvora into another application starts at [llms.txt](llms.txt) and [docs/agents/host-integration.md](docs/agents/host-integration.md).

## Commands

From the repository root, with pnpm and Node `>=22.13`:

```bash
pnpm install
pnpm run ci
pnpm --filter ./packages/payvora test
node packages/payvora/bin/payvora.js --help
```

`pnpm run ci` typechecks, runs ESLint, and runs the package tests. `pnpm run recipes` runs the advertised FakeStripe scenarios and examples. The tests compile TypeScript and then execute against `dist/`. They use SQLite and `FakeStripe`. They do not call Stripe. GitHub Actions runs the same checks on every push and pull request to `main`.

## Layout

- `packages/payvora` is the only package. Public imports are `payvora/server`, `payvora/http`, `payvora/stripe`, `payvora/types`, `payvora/testing`, `payvora/manifest`, `payvora/buyer`, and `payvora/mcp`.
- Host metadata lives in the host database. `payvora migrate` creates `payvora_*` tables. Supported URLs: `sqlite:`, `postgres:`/`postgresql:` (optional `pg`), `mysql:`/`mariadb:` (optional `mysql2`). `payvora migrate status` reports the applied version against the required schema (currently 5). Do not migrate on import. `autoMigrate` defaults to false.
- `accountId` is the host's billing subject. Payvora does not invent users. HTTP owner routes trust the host `authenticate` callback.
- Server secrets stay out of `payvora/buyer` and MCP tool arguments. Do not put shared payment tokens in tool descriptions.
- Do not claim a feature `tested` in `docs/agents/capabilities.json` unless `packages/payvora/test/payvora.test.ts` covers it. Keep `packages/payvora/capabilities.json` identical.
- Architecture choices live in `adr/`. Change a decision with a new ADR.

## Safety

- Never log Stripe secrets, webhook secrets, order access tokens, or shared payment tokens.
- `PAYVORA_LIVE_AUTHORIZED` defaults off. Live mode refuses Checkout and sync until it is explicitly true.
- Do not enable MPP or SPT in discovery as live just because the SDK can speak the protocol. `enabledLive` requires live mode, the channel, a business profile where required, and live authorization.
- Publishing is a maintainer action. Agents must not run a publish.

## Milestones in this tree

Phase 1 catalog, credits, Checkout, and webhooks. Phase 2 discounts, portal, and subscription changes. Phase 3 guest quotes and orders. Phase 4 SPT and MPP. Phase 5 CLI, MCP, buyer client, recipes, and docs. Host recipes add Nest and Next examples, ops guides, `payvora worker run --register`, and `payvora init --recipe nest|next|node`. The docs gate adds the quickstart, concepts, compatibility, the decision tree, the reference set, and the skill. That completes the library for a host to integrate. `liveStripeNetwork` stays `unsupported`. Publishing is still a maintainer action. Do not depend on Filevora. A host may install both. Payvora does not publish framework packages.
