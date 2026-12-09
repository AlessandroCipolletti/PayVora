# Production checklist

1. Run `payvora doctor --json` and `payvora config validate --json` against the production environment.
2. Apply migrations with `payvora migrate` when `payvora migrate plan` says apply is needed.
3. Register the Stripe webhook on the raw body at `/internal/webhooks/stripe`, and create that endpoint at API version `2026-11-18.endive`.
4. Keep `PAYVORA_LIVE_AUTHORIZED` false until a human approves live charges.
5. Enable `spt` or `mpp` only after the Stripe account is ready. MPP also needs a business profile id.
6. Schedule `payvora reconcile --apply` so due downgrades land and `attempting` attempts with no PaymentIntent expire after 15 minutes, including their Checkout sessions. A `processing` attempt or account purchase is settled or released when Stripe reports a terminal PaymentIntent.
7. Guest cancel is allowed for an unpaid or failed order with no processing payment. Do not put payment secrets in MCP tools.
8. Replace starter catalog amounts before live charges. `payvora worker run` needs `--register` so it loads handlers before it claims jobs.
9. Confirm capabilities in `docs/agents/capabilities.json` before claiming a feature is tested. `liveStripeNetwork` stays `unsupported`.
