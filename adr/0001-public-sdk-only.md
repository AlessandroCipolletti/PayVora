# ADR 0001 — Public SDK only

Payvora is a library the merchant runs. It does not require a Payvora account, telemetry endpoint, or hosted API. Managed billing belongs in a different project if it is ever built. Calls that would imply a Payvora cloud stay unsupported in `capabilities.json`.
