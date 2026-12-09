# 0011. Custom contracts, bank transfers, and admin operations

Sales-led prices stay off the public catalog. Payvora provisions the Stripe objects and returns a URL. The host sends the email.

## Decision

- A plan is `public` or `private`. Public listings and the merchant index include only public plans.
- A plan price can use a day, week, month, or year interval and an interval count.
- `admin.createCustomContract` creates a private plan and either a Checkout session or a `send_invoice` subscription. The invoice can carry up to four custom fields, a due date, and a fixed end.
- The first paid send-invoice activates the account and grants the period credits. When the customer paid with a card and the contract asked for it, later renewals charge that card automatically.
- A contract that activates replaces the account's previous subscription. The old subscription is canceled once the new one is paid or checked out, so a pending bank transfer never removes a live plan.
- A manual plan has a label and an expiry. The worker and reconcile expire it, which ends plan credits and freezes top-ups.
- Admins can change a plan, adjust credits, clear past due, and block an account. A block refuses debits and checkouts.

## Consequences

Schema 12 is required. Payvora does not send the invoice email. It emits `contract.invoice_created` with the URL.
