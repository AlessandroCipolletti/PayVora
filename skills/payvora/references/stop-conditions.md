# Stop conditions

Stop and tell the user when the request needs any of these:

- Enabling `all` when the user did not ask for every feature. Do not enable `all` unless the user asks. Choose with `payvora features list --json`
- Running `payvora init` without `--preset` or `--features`. That command throws `FEATURES_NOT_CONFIGURED`
- Treating an `inspect` suggestion of `all` as the set to install when `warning` is set
- Reading shared payment tokens, MPP, credit drips, clawback, or catalog cohorts before the chosen preset includes `agent-payments`, `credit-drips`, `credit-debt`, or `catalog-versions`
- Migrating before the tables and routes for that set have been shown
- `payvora features enable <id> --apply` on a database that already has data, before `--plan` has been shown
- A Payvora-hosted account, cloud, or control plane
- Crypto, stablecoin, or a payer wallet
- Marketplace Connect payouts
- Tax collected on an agent or machine payment. Payvora does not cover that path. Checkout, or pricing outside Payvora, are the options. Payvora never computes tax. The coverage table is [Tax](../../../docs/guides/tax.md).
- A claim that live mode or live MPP eligibility was tested. `stripeTestModeSuite` covers Stripe test mode only. Live mode and live MPP eligibility are not claimed
- Publishing `payvora`. Running `pnpm release` or reading or writing `.env.release.local` is a maintainer action
- Importing Filevora from Payvora, or adding a Filevora dependency to this package
- A Nest or Next npm subpath
- Putting a card number, shared payment token, or Payment credential in MCP arguments
- Enabling live Checkout, SPT, or MPP while `PAYVORA_LIVE_AUTHORIZED` is unset
- Advertising SPT or MPP as live when the channel or business profile is missing

Guest cancel of an unpaid order is supported. Do not refuse that. A processing payment cannot be canceled.

Do not migrate on import. Do not seed the starter catalog on migrate. Seed only from `catalog seed --starter`, `init --apply`, or an explicit `seedStarterCatalog` call.
