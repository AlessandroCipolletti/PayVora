# Existing application

Add Payvora beside the host's current accounts and database.

1. `payvora inspect --json` reports the package manager, framework (`nest`, `next`, `express`, `fastify`, `hono`, or `node`), and whether `PAYVORA_DATABASE_URL` is set. It does not print secrets.
2. `payvora init --recipe nest|next|node` prints the files it would write. `--apply` writes `payvora.host.example.ts`, `.env.payvora.example`, and `README.payvora.md` when they are missing, then seeds the starter catalog.
3. Point `PAYVORA_DATABASE_URL` at the host database and run `payvora migrate`.
4. Mount the handler on its own paths. Leave the host's auth and product tables in place. Save Payvora price ids on those product rows.
5. Register the raw webhook. Run `payvora doctor --json`.

`inspectProject`, `planIntegration`, `validateIntegration`, and `getDiagnostics` from `payvora/server` are the same checks the CLI runs. `getDiagnostics` is the doctor report.

If the app also uses Filevora, keep separate env prefixes, table prefixes, and HTTP mounts. Payvora does not import Filevora.
