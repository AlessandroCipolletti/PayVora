# Production checklist

1. Run `payvora doctor --json` and `payvora config validate --json` against the production environment.
2. Apply migrations with `payvora migrate` when `payvora migrate plan` says apply is needed.
3. Register the Stripe webhook on the raw body at `/internal/webhooks/stripe`, and create that endpoint at API version `2026-11-18.endive`. Subscribe to the core events plus the events of the enabled features: `checkout.session.completed`, `payment_intent.*`, `charge.dispute.*`, `charge.refunded`, and the events `payvora features list --json` names for that set. `payvora doctor` compares that endpoint. To enable a feature later, show `payvora features enable <id> --plan` before `--apply`, then add the new events.
4. Keep `PAYVORA_LIVE_AUTHORIZED` false until a human approves live charges.
5. Enable `spt` or `mpp` only after the Stripe account is ready. MPP also needs a business profile id.
6. Schedule `payvora reconcile --apply` so due downgrades land and `attempting` attempts with no PaymentIntent expire after 15 minutes, including their Checkout sessions. A `processing` attempt or account purchase is settled or released when Stripe reports a terminal PaymentIntent. The same apply replaces prices whose Stripe tax behavior is unspecified. It does not enable tax on existing subscriptions.
7. When tax mode is `stripe_tax`, confirm Stripe Tax is active, the head office is set, and a registration exists. Enable tax on existing subscriptions only with `--enable-tax-on-existing-subscriptions`, and only after accepting that exclusive prices can change what those customers pay.
8. Guest cancel is allowed for an unpaid or failed order with no processing payment. Do not put payment secrets in MCP tools.
9. Replace starter catalog amounts before live charges. `payvora worker run` needs `--register` so it loads handlers before it claims jobs.
10. Confirm capabilities in `docs/agents/capabilities.json` before claiming a feature is tested. Read `stripeTestMode` with `tested` and `productionUsage`. `stripeTestModeSuite` is `tested` for Stripe test mode. Live mode and live MPP eligibility are not claimed. `hostedControlPlane` stays `unsupported`.
11. Boostrad runs catalog, credits, credit-reservations, credit-debt, subscriptions, auto-top-up, account-purchases, discounts, trials, and vouchers on Checkout, with tax off, since 2026-12-20, on Payvora 1.0.0. That record is `productionUsage`. For every other feature, run a Stripe test-mode pass before live charges.
