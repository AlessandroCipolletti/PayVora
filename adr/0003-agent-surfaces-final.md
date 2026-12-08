# ADR 0003 — Agent surfaces are the final library boundary

Payvora's public surface is the server SDK, the HTTP adapter, the CLI, the buyer client, and MCP. Phase 5 is the last library phase.

MCP `pay_order` returns a Checkout URL and does not accept shared payment tokens or Payment credentials. The buyer CLI may send those credentials because they stay in the invoking process.

Payvora does not publish framework subpath packages. Init writes examples only.

Payvora does not depend on Filevora. A host may run both SDKs in one process with separate env prefixes, table prefixes, and HTTP mounts.

npm publish stays a maintainer action. Agents do not publish.
