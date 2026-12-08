# ADR 0004 — Account machine payments and guest catalog prices

Guest one-time catalog quotes and `defineService` orders stay payable without an account. The order access token can be used again to read the result. It has no expiry.

Credit packages and subscription plans require the host account. Checkout, a shared payment token, and MPP can pay a package or the first subscription period. Stripe invoices later periods. The agent does not present a new token for a renewal.

MCP stays Checkout-only. It can list plans, packages, and one-time prices. It does not accept a shared payment token or a Payment credential.

The host keeps its own product catalog and stores Payvora plan, package, and one-time price ids. Payvora does not list host products.
