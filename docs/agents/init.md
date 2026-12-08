# Init

`payvora inspect --json` reports the package manager, framework, whether `payvora` and `filevora` appear in dependencies, and whether `PAYVORA_DATABASE_URL` is set. It does not print secret values and does not import Filevora.

`payvora init` prints a dry-run plan. `payvora init --apply` writes `payvora.host.example.ts`, `.env.payvora.example`, and `README.payvora.md` when those files are missing. `--force` overwrites them. The env example uses only `PAYVORA_*` keys so it can sit beside `FILEVORA_*`.

The host example mentions how to wrap the Web handler for Node, Express, Fastify, Hono, or Next, and how a Nest-style `authenticate` callback returns `accountId`, `isOwner`, and `isAdmin`. Payvora does not publish framework packages.
