# Init

`payvora inspect --json` reports the package manager, framework, whether `payvora` and `filevora` appear in dependencies, and whether `PAYVORA_DATABASE_URL` is set. It does not print secret values and does not import Filevora. Framework is `nest` when `@nestjs/common` or `@nestjs/core` is installed, otherwise `next`, `express`, `fastify`, `hono`, or `node`.

`payvora init` prints a dry-run plan. `payvora init --recipe nest|next|node` selects that mount. `payvora init --apply` writes `payvora.host.example.ts`, `.env.payvora.example`, and `README.payvora.md` when those files are missing, then seeds the starter catalog. `--force` overwrites the files. The env example uses only `PAYVORA_*` keys so it can sit beside `FILEVORA_*`.

The host example migrates, seeds a plan, a credit package, and a one-time price, and exports the Web handler. `authenticate` returns `accountId`, `isOwner`, and `isAdmin` from the host session. Payvora does not publish framework packages. `payvora worker run --register` loads handlers before it claims async fulfillment jobs. See [Minimal setup](../guides/minimal-setup.md).
