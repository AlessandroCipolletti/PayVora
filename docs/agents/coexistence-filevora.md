# Payvora and Filevora

Payvora and Filevora are independent packages. Payvora does not depend on Filevora, and this repository does not run Filevora's tests.

A host such as Paddle can install both in one project:

- Packages and bins stay separate: `payvora` and `filevora`.
- Environment prefixes stay separate: `PAYVORA_*` and `FILEVORA_*`.
- The same database URL is allowed. Payvora migrates `payvora_*` tables. Filevora migrates `filevora_*` tables. Each SDK uses its own pool.
- Mount each HTTP adapter on its own routes. Payvora webhooks use `/internal/webhooks/stripe`.
- `payvora inspect` may report `hasFilevora` when that dependency is present. It does not import Filevora and it succeeds when Filevora is absent.

Do not share payment tokens, signing secrets, or MCP tool arguments between the two SDKs.
