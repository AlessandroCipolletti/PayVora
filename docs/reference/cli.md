The Feature column is the registry owner. `core` is always on.

# CLI

`payvora` reads `PAYVORA_*` from the environment. `--features` replaces `PAYVORA_FEATURES` for that command. `--json` is the default except for `docs` and `mcp`.

```text
payvora info|doctor|migrate|migrate status|migrate plan|features list|features enable|features disable|inspect|init|docs|reconcile|prune|worker run|manifest|config validate|discovery export|test|buy|catalog|mcp
```

| Command | What it does | Feature |
| --- | --- | --- |
| `info --json` | Package name and manifest version | core |
| `doctor --json` | Schema, Stripe mode, pinned API version, SQLite driver, and channel checks. It checks migration, dormant data, incomplete activation, missing dependencies, and options set for a disabled feature. It lists the Stripe webhook event types the enabled features require. Outside fake mode, with a secret key, it reads webhook endpoints and compares the one whose URL ends with `/internal/webhooks/stripe`. A missing or different event list warns. An unreadable endpoint fails the check. Fake mode does not call Stripe. When `stripe.tax.mode` is `stripe_tax`, it also warns about inactive Stripe Tax, a missing head office, no registration, an unspecified price, a recent untaxed charge, and SPT or MPP. Those warnings stay ok. `node:sqlite` warns. Exit 1 when not ok | core |
| `migrate` | Apply one baseline per configured feature. `PAYVORA_FEATURES` or `features` is required. Without it, startup throws `FEATURES_NOT_CONFIGURED` | core |
| `migrate status` | Report each feature baseline | core |
| `migrate plan` | List feature baselines that still need apply | core |
| `features list` | Short list of every feature and preset | core |
| `features list --json` | For every feature: id, summary, requires, tables, routes, webhook events, config keys, and env keys. Also every preset and its expanded ids. Derived from the registry | core |
| `features enable <ids> --plan` | List tables to create, routes that will appear, Stripe webhook event types to add, config keys that become valid, and each activation step with a row count. Does not change the database | core |
| `features enable <ids> --apply` | Migrate those features, run activation, mark them enabled, and print the `PAYVORA_FEATURES` line to add. `--grant-now` grants the current credit period immediately. A second apply does nothing | core |
| `features disable <id> --plan` | List live state that blocks disabling. Does not change the database | core |
| `inspect --json` | Package manager, framework, Payvora, Filevora, database URL presence, and one suggested preset with the signal that led to it. `warning` is set when `all` comes only from host files that do not name a product. Does not change files. No secret values | core |
| `init` | Dry-run file plan. With no `--preset` or `--features`, the command throws `FEATURES_NOT_CONFIGURED` | core |
| `init --features <ids>` | Write the env example and the host example with those ids. An unknown id fails the same way startup does | core |
| `init --preset <name>` | Write the env example and the host example with that preset. An unknown preset fails the same way startup does | core |
| `init --recipe nest\|next\|node` | Choose the host example. Nest wins when both Nest and Next are installed. Express detection and the node recipe export `expressMiddleware` | core |
| `init --apply` | Write missing files, then seed the starter catalog. `--force` overwrites files | core |
| `config validate --json` | Check the environment without opening Stripe | core |
| `discovery export --json` | Payment capabilities for the current config | core |
| `manifest --json` | `capabilities.json` | core |
| `docs --topic <topic>` | A short guide. Topics include configuration, checkout, orders, credits, trials, catalog, buyer, mcp, limitations | core |
| `reconcile --json` | Dry run of stale attempts, processing PaymentIntents, due downgrades, untaxed subscriptions, unspecified prices, and unrecognized customer locations. `tax.notice` says that exclusive prices can change what existing customers pay | core |
| `reconcile --apply` | Expire stale Checkout attempts, settle or release a terminal processing intent, apply due downgrades, and replace unspecified prices. It does not enable tax on an existing subscription | core |
| `reconcile --enable-tax-on-existing-subscriptions` | Enable automatic tax on subscriptions that do not already have it. Exclusive prices can change what existing customers pay. This flag applies even when the rest of reconcile is a dry run | core |
| `prune` | Delete handled webhook inbox rows, published outbox rows, expired challenges, and settled reservations older than the retention window | core |
| `prune --dry-run` | Count those rows without deleting them | core |
| `worker run --register <module>` | Load handlers, then claim async jobs. `--once` claims one job and exits | core |
| `catalog seed --starter` | Placeholder plan, pack, one-time price, and example service | catalog |
| `catalog sync --all` | Sync every active currency price | catalog |
| `catalog upsert-plan\|upsert-pack\|upsert-one-time\|set-price` | JSON on `--input` | catalog |
| `test --scenario <name>` | FakeStripe scenario | core |
| `buy <action> --base-url <url>` | Merchant HTTP. See [Buyer](../agents/buyer.md) | guest-orders |
| `mcp` | Checkout-only tools on stdin and stdout | guest-orders |

`worker run` without `--register` exits with `INVALID_INPUT` and does not claim jobs. The module default-exports `async function register(payvora)` or exports `registerServices`. Use a `.js` or `.mjs` file for the published `payvora` binary.

`buy pack` and `buy plan` send the host account bearer with `--account-token`. The host maps that bearer to `accountId`. Those actions do not create a Payvora user.

The capability manifest names these commands exactly: `init --json`, `catalog set-price`, `worker run --once --register <module>`, `init --recipe nest|next|node`, `features list`, `features list --json`, `init --features <ids>`, and `init --preset <name>`.
