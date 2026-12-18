# Agents working in this repository

Payvora is the public payment SDK. Do not add a hosted control plane, Payvora accounts, or a required cloud. `hostedControlPlane` stays `unsupported`.

This file is for changing the SDK. An agent integrating Payvora into another application starts at [llms.txt](llms.txt), chooses a preset before the first migrate, and then reads [docs/agents/host-integration.md](docs/agents/host-integration.md).

## Commands

From the repository root, with pnpm and Node `>=22.13`:

```bash
pnpm install
pnpm run ci
pnpm run verify
node packages/payvora/bin/payvora.js --help
```

`pnpm run ci` typechecks and runs ESLint only. Husky pre-commit runs `pnpm run ci`. GitHub Actions runs the same script on every push and pull request to `main`.

`pnpm run verify` runs `pnpm run ci`, the package tests, and the release-script tests. Run verify before opening a pull request. The tests compile TypeScript and then execute against `dist/`. They use SQLite and `FakeStripe`. They do not call Stripe.

`pnpm run recipes` runs the advertised FakeStripe scenarios and examples. The monthly scheduled workflow runs `pnpm run verify` and `pnpm run recipes`.

## Layout

- `packages/payvora` is the only package. Public imports are `payvora/server`, `payvora/http`, `payvora/stripe`, `payvora/types`, `payvora/testing`, `payvora/manifest`, `payvora/buyer`, and `payvora/mcp`.
- Host metadata lives in the host database. `payvora migrate` creates `payvora_*` tables. Supported URLs: `sqlite:`, `postgres:`/`postgresql:` (optional `pg`), `mysql:`/`mariadb:` (optional `mysql2`). `payvora migrate status` reports each feature baseline. Do not migrate on import. `autoMigrate` defaults to false. SQLite prefers optional `better-sqlite3`, falls back to `node:sqlite` with a doctor warning, and uses WAL for file databases.
- `accountId` is the host's billing subject. Payvora does not invent users. HTTP owner routes trust the host `authenticate` callback.
- Server secrets stay out of `payvora/buyer` and MCP tool arguments. Do not put shared payment tokens in tool descriptions.
- Do not claim a feature `tested` in `docs/agents/capabilities.json` unless a file in `packages/payvora/test/*.test.ts` covers it. Keep `packages/payvora/capabilities.json` identical.
- Add a selectable feature only in the registry, then its migration, routes, activation, live-state check, and docs. Do not assign a table, route, webhook, task, config key, or env key in a second place.
- Architecture choices live in `adr/`. Change a decision with a new ADR.

## Git and collaboration

- Direct pushes to `main` are for the repository owner only. Other contributors use pull requests.
- On GitHub, protect `main`: require a pull request before merge and restrict who can push (owner only).

## Safety

- Never log Stripe secrets, webhook secrets, order access tokens, or shared payment tokens.
- `PAYVORA_LIVE_AUTHORIZED` defaults off. Live mode refuses Checkout and sync until it is explicitly true.
- Do not enable MPP or SPT in discovery as live just because the SDK can speak the protocol. `enabledLive` requires live mode, the channel, a business profile where required, and live authorization.
- Publishing is a maintainer action (`pnpm release`, see [docs/releasing.md](docs/releasing.md)). Agents must not run it, and must not read or write `.env.release.local`.
- Payvora never computes tax and does not send `managed_payments`. Stripe Tax runs only when `stripe.tax.mode` is `stripe_tax`. Do not enable automatic tax on an existing subscription except `payvora reconcile --enable-tax-on-existing-subscriptions`. The scope is [docs/guides/tax.md](docs/guides/tax.md) and [adr/0021-tax-scope.md](adr/0021-tax-scope.md).

## Milestones

Shipped behavior is listed in [CHANGELOG.md](CHANGELOG.md). `stripeTestModeSuite` is `tested` for Stripe test mode. Live mode and live MPP eligibility are not claimed. `hostedControlPlane` stays `unsupported`. Publishing is still a maintainer action (`pnpm release`). Do not depend on Filevora. A host may install both. Payvora does not publish framework packages. Express hosts call `expressMiddleware` from `payvora/http`.
