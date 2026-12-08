# Security

Report vulnerabilities privately to the maintainer. Do not open a public issue with a live secret or a working payment bypass.

- Stripe secret keys and webhook secrets stay on the server.
- Webhook handlers require a valid `stripe-signature` over the raw body.
- Order access tokens are returned once and stored only as SHA-256 hashes.
- Shared payment tokens and Payment credentials are not accepted by MCP tools. The buyer CLI accepts them only as process flags or environment variables and does not log them.
- Webhook handlers require the raw request body. Do not re-serialize JSON before verifying `stripe-signature`.
- Live mode does nothing until `PAYVORA_LIVE_AUTHORIZED=true`.
- Logs and `redactConfig` must not include secrets. If you add a log line, keep tokens out of it.
