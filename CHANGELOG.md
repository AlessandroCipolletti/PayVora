# Changelog

## Unreleased

A literal `features` value passed to `createPayvora` or `createBuyer` narrows the client to core and that selection. A comma list or array widens it when a feature is added later. A plain string stays the full client. Agent preset pages are `docs/agents/presets/<name>.md`. The README badge for `stripe-test-mode` is the run that calls Stripe with a test key. `seedStarterCatalog` writes credit packs, top-ups, and the sample service only when those features are enabled.

## 0.1.0

### Express mount

`payvora/http` exports `expressMiddleware`. It forwards the raw Node request, including `POST /internal/webhooks/stripe`, to `createPayvoraHandler`. Mount it before `express.json()`. Hosts copy `host.snippet.ts` from the matching example. The in-repo runners stay on the build output.

### npm release

Maintainers publish from `main` with `pnpm release`. `patch`, `minor`, and `major` publish the stable version. `prerelease` publishes a beta, and `rc` publishes a release candidate, both on the npm dist-tag `next` so `npm install payvora` stays on the latest stable version. `pnpm release:dry` runs the checks and a publish dry run. The version bump updates package.json, the CLI, OpenAPI, MCP, both capability manifests, and both integration manifests together. The npm token stays in `NPM_TOKEN` or `.env.release.local`.

### Stripe test-mode suite

Payvora's suite calls Stripe with a test key and runs the same scenarios on FakeStripe. It is not part of `pnpm test` or `pnpm run ci`. `liveStripeNetwork` is now `stripeTestModeSuite`, and that flag is `tested`. `stripeTestMode` records each capability as tested or skipped from the scenario catalog. Live mode and live MPP eligibility are not claimed. `hostedControlPlane` stays `unsupported`.

The suite retries a hosted Checkout scenario once. `RealStripe` accepts a test-only customer test clock and retries idempotent calls on 429, 5xx, and network errors. Lookup keys move off inactive prices. A due downgrade releases the subscription schedule before the price change. Renewal billing counts metered usage, applies a coupon to the licensed subtotal, and records prorations. The invoice charge id is read from the invoice payment. Card confirmation sends SetupIntent `mandate_data`. An invalid tax id is rethrown instead of opening Checkout.

The MPP challenge receipt stays unverified because Stripe does not document a test-mode MPP challenge and receipt.

### Public API validation

Every public host method, HTTP route, MCP tool, guest-service input, buyer call, CLI JSON command, and Stripe port method checks its arguments and its result. A bad input is `INVALID_INPUT` (422). A bad result is `INVALID_OUTPUT` (500). The message names the field, the expected type, and the received value. Secret and payment-token values are left out. Query `limit` must be an integer string. A JSON boolean rejects the string `"false"`.

### Stripe API version

Once a month, the pinned Stripe API version is compared with the ApiVersion published by the latest stable stripe package. A newer version opens one issue, and the pin stays unchanged.

### Dependencies

Dependency updates come from Dependabot. Patch and minor updates auto-merge after CI passes, and major updates stay open for review.

### Monthly CI

Once a month, CI runs the full check and the recipes on Node 22 and Node 26. The Stripe test-mode workflow is separate. It does not run on pull requests, and a missing test key skips it without failing the release.

### Production evidence

The capability manifest records `productionUsage`, the derived `productionVerified` view, and a `maintenance` policy. Boostrad is the first entry: live Checkout since 2026-12-20 on Payvora 1.0.0, with `lastVerified` left null until the verification workflow writes it. That workflow writes the date after a successful fetch and leaves the entry unchanged when the fetch fails. `stripeTestModeSuite` is the Stripe test-mode claim. `tested` still means automated coverage.

### Public usage endpoint

`GET /v1/powered-by` stays off unless `publicUsageEndpoint.enabled` is true. The body is the library name and, by default, the major version only. `exact` sends the full package version. `none` omits the version. Publishing the exact version helps an attacker find installs with a known issue, which is why `major` is the default. The route is absent from OpenAPI while the flag is off.

### Feature docs

Agents choose a feature set from [docs/features.md](docs/features.md) after reading capabilities. `payvora features list --json` is that registry. Recipes and examples name the set they use. The paid API, buyer, MCP, and owner-billing examples run that set. The capability manifest keeps each flag and records which feature owns it, plus preset table and route counts. Docs drift when a table, route, event, or recipe disagrees with the registry. `schemaVersion` stays 1.

### Feature agent tools

An agent can list, init, inspect, and doctor a feature set without reading the source. `payvora features list` prints each feature and preset. `--json` adds requires, tables, routes, webhook events, config keys, and env keys from the registry, plus each preset's expanded ids. `payvora init --features` or `--preset` writes that set into the env example and the host example. An unknown id or preset fails the same way startup does. `payvora inspect` suggests one preset and names the file or code signal, including a `features` value already written in host code. It does not change files. `payvora doctor` checks migration, dormant data, incomplete activation, missing dependencies, and options set for a disabled feature. It lists the Stripe webhook event types the enabled features require. Outside fake mode, with a secret key, it reads webhook endpoints and compares the one whose URL ends with `/internal/webhooks/stripe`. A mismatch warns. An unreadable endpoint fails the check. Fake mode does not call Stripe.

### Feature lifecycle

`payvora features enable <ids> --plan` lists the tables to create, the routes that will appear, the Stripe webhook event types to add, the config keys that become valid, and each activation step with a row count. `--apply` migrates the feature, runs activation, marks it enabled, and prints the `PAYVORA_FEATURES` line to add. A second apply does nothing. Startup fails while activation is incomplete. `credits` grants existing subscribers at the next renewal, and `--grant-now` grants the current period immediately. `catalog-versions` publishes one default catalog from the current prices and binds existing subscribers to those entries. With no current prices it finishes without publishing an empty catalog. `metered-overage` and `auto-top-up` sync Stripe prices or meters only for plans already configured to use them. Every other feature has no activation step. `payvora features disable <id> --plan` lists live state that blocks disabling and does not change the database. Payvora does not drop tables.

### Feature runtime

Enabled features are the only routes, OpenAPI paths, merchant index sections, and MCP tools that are mounted. A disabled SDK method fails with `FEATURE_NOT_ENABLED`. Webhooks for a feature that is off are stored as ignored and acknowledged. Reconcile and the worker run sweeps only for enabled features. Credit grants, lot rolls, and cross-feature reads are skipped or rejected when that feature is off. A guest order records a purchase only when account-purchases is on. Subscription updates, refunds, disputes, and tax reconcile read add-on, order, and price tables only when that feature is on. A host with every feature on keeps the same balances and charges.

### Feature selection

`PAYVORA_FEATURES` or `createPayvora({ features })` is required. The CLI `--features` flag replaces the env var. Presets and ids must resolve to the same set when both are set. A missing requirement, an unknown id, `spt` or `mpp` without `agent-payments`, and a catalog or config field owned by a disabled feature fail closed. A configured feature that is not migrated fails until `payvora migrate`, unless `autoMigrate` is on. A migrated feature that is not configured and still has active data fails startup. With no active data, doctor warns.

### Feature baselines

`payvora migrate` applies one baseline per feature, including core, in dependency order. Until feature selection is configured, that is every feature, so existing callers still get the full schema. Shared columns stay on the core tables. A database whose old schema table is at version 3, and whose DDL matches those baselines, is marked migrated and enabled without rewriting rows. The old version table stays. `payvora migrate status` and `payvora migrate plan` report each feature. The migration is safe to run again.

### Feature registry

The feature registry is the source of truth for which feature owns each table, route, webhook, task, config key, env var, and capability flag. Presets are `all`, `credits-only`, `saas`, `saas-credits`, and `paid-api`. Runtime behavior is unchanged.

### Feature map

`docs/internal/feature-map.md` and `docs/internal/feature-map.json` name one owner for every table, route, webhook, task, event, config key, and command, and the cross-feature reads and writes. Credit grants from packs, one-time prices, contracts, seats, and manual plans are included. `prune`, `catalog upsert-pack`, `catalog upsert-one-time`, and `help` are listed even though they are not in the capability command list. This is a map only. Behavior is unchanged.

### Tax lookup failures stay inside reconcile

A Stripe price, subscription, or customer tax lookup that fails is skipped for that row. Reconcile still expires credits, vouchers, and drips. A price Stripe can no longer retrieve is reported as unspecified, so `--apply` can replace it. Doctor keeps that as a warning and still exits 0.

### Tax guide for agents

The integration skill and the repository agent notes link the tax guide. ADR 0009 now points at the tax-scope decision instead of the retired `stripe.automaticTax` flag.

### Tax doctor and reconcile

`payvora reconcile --json` reports active subscriptions with automatic tax disabled, synced prices whose Stripe tax behavior is unspecified, and customers whose tax location is unrecognized. `--apply` replaces an unspecified price by creating a new price and moving the lookup key. It does not enable tax on an existing subscription. `--enable-tax-on-existing-subscriptions` is the only flag that does. Its help text and JSON notice say that exclusive prices can change what existing customers pay. When tax mode is `stripe_tax`, `payvora doctor` warns with `TAX_SETTINGS_INACTIVE`, `TAX_HEAD_OFFICE_MISSING`, `TAX_REGISTRATION_MISSING`, `TAX_BEHAVIOR_MISSING`, `TAX_PRICE_UNSPECIFIED`, `TAX_UNTAXED_CHARGE`, and `TAX_MACHINE_CHARGE_UNTAXED`. Those warnings do not fail the report. SPT and MPP charges stay untaxed. Managed Payments stays unsupported. Payvora does not compute tax.

### Tax records and quotes

Payment logs, orders, and purchases store subtotal, discount, tax, total, tax behavior, and tax status. A successful Stripe Tax calculation is `taxed`, including a zero amount when the location is not collecting. An untaxed retry or a Stripe-disabled tax result is `untaxed`. Tax mode `off` is `not_applicable`. Null on older rows means `unknown`. Reporting currency converts both the total and the tax. Quotes keep the catalog amount and return `taxTreatment`: `included`, `added_at_checkout`, or `none`. `subscription.created` carries the same breakdown as a renewal. A Checkout payment that settles from the PaymentIntent still stores the session breakdown. Custom-contract checkout and a paid send-invoice contract store it too. An SPT or MPP charge is a final amount with no tax added. Invoice refunds keep the Refunds API and add a credit note that references the refund. Checkout payments with no invoice refund the PaymentIntent only. Refunded tax comes from the Stripe object when it is present, and otherwise a proportional estimate is stored and marked estimated. The required schema version is 3.

### Tax on charges

When `stripe.tax.mode` is `stripe_tax`, Checkout, off-session invoices, subscriptions created after an SPT or MPP charge, off-session trial conversions, and send-invoice subscriptions send automatic tax. The machine charge that paid the first period stays untaxed. Checkout also sends the configured billing address and tax ID collection, and updates the customer name and address when a customer already exists. The default `onCalculationError` of `fail` throws `TAX_CALCULATION_FAILED` and does not charge without tax. `charge_untaxed` retries without tax only for `customer_tax_location_invalid`, `invalid_tax_location`, and `stripe_tax_inactive`. After that charge succeeds it emits `tax.charged_untaxed` and marks the payment. Any other tax error, including `tax_id_invalid`, is rethrown. An unrecognized location throws `TAX_LOCATION_MISSING` unless that fallback is on. A known location where Stripe collects no tax proceeds. A failed location lookup stays a Stripe error. Subscription updates, automatic collection, and schedule phases send `automatic_tax[enabled]=true` only when Stripe already has it enabled, and never send `enabled=false`. Invoice previews include subtotal, discount, tax, and total. Checkout discounts come from `total_details.amount_discount`. An `invoice.paid` whose automatic tax was disabled for a missing location is recorded, the payment is marked, and the invoice is not voided.

### Tax configuration

`stripe.automaticTax` and `stripe.automaticTaxFallback` are rejected. Checkout and off-session invoices follow `stripe.tax.mode` (`off` or `stripe_tax`) and retry without tax only when `stripe.tax.onCalculationError` is `charge_untaxed`. `stripe_tax` requires `stripe.tax.defaultTaxBehavior`. Prices can store a tax behavior and a tax code. A behavior change creates a new Stripe price and moves the lookup key. The required schema version is 2. A database already at version 1 gains the nullable tax columns on the next `payvora migrate`.

### Single schema migration

`payvora migrate` creates every table in one step. The required version is 1. The earlier numbered steps are gone because no host database was migrated with them.

### Documentation

The README, compatibility page, and AGENTS.md point at `payvora migrate status` for the required schema. Checkout and off-session invoices send Stripe Automatic Tax only when `stripe.tax.mode` is `stripe_tax`. `stripe.tax.onCalculationError` set to `charge_untaxed` retries without tax only for the three tax location and inactive-tax error codes. Guest quote tax stays zero. Guides cover lots, rollover, spending limits, reservations, debt, vouchers, trials, metered overage, private plans and contracts, versioned catalogs, refunds, tax IDs, and the subscription lifecycle. Reference pages name the public SDK methods, HTTP routes, CLI commands, domain events, and error codes.

### Stripe API version

Every Stripe request sends `Stripe-Version: 2026-11-18.endive`. `stripe.apiVersion` or `PAYVORA_STRIPE_API_VERSION` can replace it with another `YYYY-MM-DD.lettername` value. Empty and preview versions fail config validation. A webhook rendered with a different `api_version` is still handled. `payvora doctor` warns when a stored event differs, and the webhook endpoint should be created at the pinned version. Resetting a subscription billing cycle sends `billing_cycle_anchor[type]=now`.

### SQLite driver

`sqlite:` URLs open with optional `better-sqlite3`. If that package cannot be loaded, Payvora uses `node:sqlite` and `payvora doctor` warns. File databases use WAL. `storage.sqlite` can force either driver.

### SQLite transactions

Concurrent work on one SQLite connection no longer shares a single transaction. A rollback in one caller leaves another caller's committed writes in place. A transaction started inside a transaction still joins that transaction.

### Operational retention

Schema 20 adds pruning for operational tables. `maintenance.prune` and `payvora prune` delete handled webhook inbox rows, published outbox rows, expired challenges, and settled credit reservations after a configurable window. The defaults are 30, 30, 7, and 90 days. A dry run counts without deleting. The worker does not prune unless `retention.autoPruneInWorker` is true. Ledger, payment, order, purchase, and audit rows stay, as do pending or dead-letter outbox rows, failed webhooks, and active holds.

### Seat subscriptions and recurring add-ons

Schema 19 adds an optional seat count on a subscription and recurring add-ons as extra Stripe subscription items. Seat quantity defaults to 1. Credits stay unscaled unless the plan sets creditsScaleWithSeats. A seat increase grants only the extra credits. A decrease leaves the balance as it is. Add-on credits are granted at checkout and at each renewal, including the first grant of an annual monthly drip. Later drips stay the plan amount times the seat count. A Customer Portal quantity change updates the stored seats and add-ons without granting credits twice.

### Annual monthly credit drips

Schema 18 adds an opt-in monthly credit drip for annual subscriptions. The default stays an upfront grant of the full year. A plan or catalog entry can instead release one twelfth at checkout and one twelfth on each later calendar month. Unused plan credits follow the plan rollover policy between drips. Drips wait while the account is paused, past due, blocked, or canceled, and a plan change or cancellation stops the old schedule.

### Credit debt

Schema 17 adds an opt-in credit debt balance. It stays off unless `allowNegativeCreditBalance` is true. A refund, a lost dispute, or a voucher revocation then records the credits that were already spent and could not be clawed back. The next credit grant repays that debt before minting new credits. While debt remains and `blockDebitWhenInDebt` is left on, debits and new holds are refused. An admin can forgive some or all of the debt. Payvora does not invoice the debt in cash.

### Credit reservations

Schema 16 adds two-phase credit spending. A host can reserve an integer amount, capture the actual cost (restoring the unused difference or debiting more when the job costs more), or release the hold. A time limit returns the credits automatically. The balance reports how many credits are still reserved. Active holds count toward the account spending limit.

### Credit vouchers

Schema 15 adds opt-in credit voucher and access-code batches. A batch is either one shared code with a redemption cap or up to 1,000 single-use personal codes. Redeeming a code grants a time-boxed promo credit lot, including to an account with no subscription. The same account can redeem a batch once. Disabling a batch or code blocks new redemptions and leaves existing grants in place. Extending the expiry updates active lots. A top-up can raise the batch value for future redemptions or add credits to active grants. Revoking claws back only unspent credits. A worker sweep ends grants after the batch expiry. Depletion events fire at 50%, 80%, and 100% of the batch capacity. The host decides the integer credit amount. Payvora does not convert a currency budget into credits and does not send the codes.

### Versioned catalogs

Schema 14 adds opt-in immutable catalog versions. A draft can be edited without calling Stripe. Publishing hashes the commercial terms, reuses matching Stripe prices and coupons, and archives the previous default catalog. Existing subscribers stay on the catalog entry they bought. Resolution checks a cohort catalog, then an active promotional overlay, then the subscriber's bound catalog, then the published default. `catalog.upsertPlan`, `listPublicPlans`, and `syncAll` keep working when no versioned catalog is used.

### Free trials

Schema 13 adds opt-in native Stripe trials and card-required SetupIntent trials. A native trial keeps the account trialing so credits can still be spent. A card-required trial saves a card, grants a capped trial credit lot, reminds the account, and converts off session with retries and an optional cheaper plan. The host can refuse a card before the trial starts. Repeated setup failures cancel the SetupIntent.

### Custom contracts

Schema 12 adds private plans, flexible billing intervals, per-account custom contracts, manual off-Stripe plans, and account blocks. A private plan stays out of the public catalog and the merchant index. A custom contract can bill every few months, end on a fixed date, include metered overage, and collect by Checkout or by a bank-transfer invoice. Paying that invoice with a card can switch later renewals to automatic card charges. A manual plan expires back to no plan. Admins can change a plan, adjust credits, clear a past-due flag, and block or unblock an account. A blocked account cannot spend credits or start Checkout. An activated custom contract cancels the account's previous subscription, and a manual plan can be assigned to an account that does not exist yet.

### Metered overage

Schema 11 stores a plan overage mode, a Billing Meter, overage prices, and the account's unbilled metered credits. An opted-in active account can keep spending after its lots are empty. The overflow is an integer ledger row and one Stripe Billing Meter event. A renewal clears the local counter. A plan swap or immediate cancel sends a negative meter event for the unbilled amount. Auto top-up packs stay the default.

### Refunds, invoices, tax, and discounts

Schema 10 stores refunded and disputed amounts, optional reporting-currency totals, and discount duration, plan limits, and one-time applicability. Admins can refund an order, a purchase, a payment log, a Stripe invoice, or a payment intent. A full refund can claw back unspent credits. Refunds and disputes that start in Stripe update the same records. Invoice list and retrieval, opt-in Automatic Tax, and customer tax IDs are available. Discounts can repeat, last forever, target several plans, apply to one-time prices, and resolve to a single best offer.

### Credit lots

Schema 9 stores credit lots and usage milestones. Debits spend rollover, then plan credits, then promo and trial, then top-ups. Unused plan credits follow the plan rollover policy on renewal, upgrade, downgrade, and early renewal. Cancel expires plan and rollover credits and freezes paid top-ups until the next subscription. Hosts can read a balance breakdown, page the ledger, set a spending cap, and buy a credit pack on the saved card with Checkout as the fallback.

### Subscription lifecycle

Schema 8 stores pause windows, cancel reasons, save-offer cooldowns, and upgrade attempts. Hosts can cancel, reactivate, pause a cycle, resume with payment, preview a change, switch month and year on the same plan, renew early, and grant a save offer. Upgrades keep the subscription currency, choose a proration mode, and return a 3DS action without marking the account past due. Portal sessions can restrict self-serve cancel. Past-due webhooks are re-read from Stripe before a debit is blocked. A replaced subscription is canceled without wiping the new one.

### Lifecycle events

Schema 7 extends the outbox with delivery status, attempts, backoff, and a lease. Billing changes write a typed domain event in the same transaction. Listeners run after commit. A thrown listener is retried with backoff and then dead-lettered. `outbox.processBatch`, admin replay, doctor, reconcile, and `payvora worker run` drain that queue.

### Production hardening

Schema 6 adds account email, name, and metadata, plus webhook inbox status. Postgres and MySQL transactions stay on the connection that opened them. Webhook signatures accept every `v1` value so a secret can rotate, and a failed delivery stays retryable. Hosts can replace the in-memory lock. RealStripe reuses an unchanged price, transfers `lookup_key` when the amount changes, expands the upgrade invoice, voids a failed auto top-up invoice, and sets `trial_end` on a subscription created from an already-paid charge. `current_period_end` is read from the subscription item when Stripe omits it at the top level. An account with an active subscription cannot open a second subscription Checkout. Guest catalog orders reuse the synced price.

### Docs

Public docs now run from env and seed through mount, then the human, guest, and account paths: quickstart, concepts, compatibility, the decision tree, and the reference set. The skill states guest versus account rules, the indefinite access token, multi-currency prices, Nest and Next mounts, and stop conditions. The npm package ships `capabilities.json`, `payvora.integration.json`, and `schemas/`. `hostedControlPlane` stays unsupported.

### Host recipes

Nest and Next examples mount the HTTP adapter, keep the webhook body raw, and seed the starter catalog so a plan, a credit package, and a one-time price are listed immediately. `payvora init --recipe nest|next|node` writes that surface. `payvora worker run --register` loads service handlers before it claims async fulfillment jobs. `inspectProject`, `planIntegration`, `validateIntegration`, and `getDiagnostics` wrap the same CLI checks.

### M2M catalog

Plans, credit packages, and one-time offers have a price per currency. `catalog.syncAll` creates a Stripe price for each one. Guests can quote a one-time catalog price and keep the access token for repeat downloads. Account credit packages and the first subscription period can be paid with Checkout, a shared payment token, or MPP. Renewals stay on Stripe invoices. Unpaid orders can be canceled. Receipts and amount-capped refunds are available, including an admin refund. A processing account purchase is settled by its PaymentIntent webhook or by reconcile, after the credits are granted, and a repeated settle does not write a second payment log. One-time Checkout grants the credits configured for the charged currency. Schema version 5.

### Reliability

PaymentIntent webhooks settle or release guest attempts. Reconcile retrieves a stale processing PaymentIntent and settles it or releases the channel when Stripe is terminal. RealStripe verifies a shared payment token before confirm. Credit updates lock the account row on Postgres and MySQL. Async jobs use a lease and fencing token. Disputes are recorded and block refunds while open. Payment logs store plan, package, one-time price, and channel ids. Migrating to schema 4 backfills those columns from existing log metadata and payment type. Schema version 4.

### Phase 1

Plans, one-time prices, credits, packages, auto top-up, Stripe sync and Checkout, webhooks, and the debit API. Tests use SQLite and a fake Stripe port.

### Phase 2

Discount codes, the Customer Portal, subscription upgrades, scheduled downgrades, and admin audit HTTP.

### Phase 3

Guest quotes, orders, Checkout fulfillment, and stale Checkout replacement.

### Phase 4

Direct shared payment tokens and Stripe MPP charge challenges on the same order, with honest discovery gates.

### Phase 5

Agent CLI (`inspect`, `init`, `doctor`, `config validate`, `discovery export`, `test --scenario`, `buy`, `mcp`), buyer helpers, stdio MCP, recipes, OpenAPI and JSON schemas, and publish notes for maintainers. Live Stripe network behavior is not claimed. Payvora does not depend on Filevora.
