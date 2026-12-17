# Existing application

Feature set: all

Add Payvora beside the host's current accounts and database. Choose a set from [Features](../features.md) before the first migrate. `payvora inspect` suggests one preset. A suggestion of `all` when the host files do not name a product yet means the choice is still open. `payvora init --preset <name>` or `--features <ids>` writes that set. `payvora init` with no `--preset` writes `all`. This page's files use `all` because the starter seed writes a plan, a pack, a top-up price, and a service. Do not copy that set unless the user asked for every feature. On a database that already has data, show `payvora features enable <id> --plan` before `--apply`.

1. `payvora inspect --json` reports the package manager, framework (`nest`, `next`, `express`, `fastify`, `hono`, or `node`), whether `PAYVORA_DATABASE_URL` is set, and one suggested preset. It does not print secrets.
2. `payvora init --preset <name> --recipe nest|next|node` prints the files it would write. `--apply` writes `payvora.host.example.ts`, `.env.payvora.example`, and `README.payvora.md` when they are missing, then seeds the starter catalog. Keep the same `--preset`. Without it, the env example is `all`.
3. Point `PAYVORA_DATABASE_URL` at the host database and run `payvora migrate`.
4. Mount the handler on its own paths. Leave the host's auth and product tables in place. Save Payvora price ids on those product rows.
5. Register the raw webhook. Run `payvora doctor --json`.

`inspectProject`, `planIntegration`, `validateIntegration`, and `getDiagnostics` from `payvora/server` are the same checks the CLI runs. `getDiagnostics` is the doctor report.

If the app also uses Filevora, keep separate env prefixes, table prefixes, and HTTP mounts. Payvora does not import Filevora.
