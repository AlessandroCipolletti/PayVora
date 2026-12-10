# Tax

Payvora never computes tax. When `stripe.tax.mode` is `stripe_tax`, Payvora asks Stripe Tax to calculate it on every charge path Stripe supports. When the mode is `off`, Payvora sends no automatic tax and records the result as not applicable. Managed Payments is not supported, and Payvora does not send `managed_payments`.

The merchant's own Stripe account is the merchant of record.

## Dashboard

In the Stripe Dashboard, activate Stripe Tax, add a head office address, and add a tax registration for each country where you collect. `payvora doctor` reads `GET /v1/tax/settings` and `GET /v1/tax/registrations` through FakeStripe in fake mode. It warns, and still exits 0, when the settings status is not `active`, the head office is missing, or no active registration exists.

## Config

```json
{
  "stripe": {
    "tax": {
      "mode": "stripe_tax",
      "defaultTaxBehavior": "exclusive",
      "defaultTaxCode": "txcd_10000000",
      "billingAddressCollection": "required",
      "collectTaxIds": true,
      "onCalculationError": "fail"
    }
  }
}
```

`defaultTaxBehavior` is required for `stripe_tax`. `inclusive` means the catalog amount already contains tax. `exclusive` means Stripe adds tax on top, so the customer can pay more than the catalog amount. A price can override the default with its own `taxBehavior` and `taxCode`. `billingAddressCollection` is `auto` or `required` and defaults to `required`. `collectTaxIds` defaults to true. Checkout sends both, and when a customer already exists it also sends `customer_update[name]=auto` and `customer_update[address]=auto`.

`onCalculationError` defaults to `fail`. `fail` throws `TAX_CALCULATION_FAILED` and does not charge without tax. `charge_untaxed` retries without tax only for `customer_tax_location_invalid`, `invalid_tax_location`, and `stripe_tax_inactive`. Any other code, including `tax_id_invalid`, is rethrown.

## Coverage

| Flow | Tax |
| --- | --- |
| Checkout for a subscription, a credit pack, a one-time price, or a guest order | Covered |
| Renewals, upgrades, and scheduled downgrades | Covered |
| Off-session credit packs, auto top-up, and trial conversion | Covered when the customer location is known |
| Custom contracts, card and bank transfer | Covered |
| Metered overage | Covered through the subscription |
| An SPT or MPP charge, including a guest order or a credit pack | Not covered. The amount is final |
| The first subscription period paid with SPT or MPP | Not covered. Later renewals are covered |
| Managed Payments | Not supported |

Off-session packs, auto top-up, and trial conversion retrieve the customer with `expand[]=tax` before the charge. `unrecognized_location` with `fail` throws `TAX_LOCATION_MISSING` and emits `tax.location_missing`. The same status with `charge_untaxed` continues, and after a successful charge Payvora emits `tax.charged_untaxed`. `not_collecting` stays on automatic tax and records a zero tax amount as `taxed`. A failed location lookup stays a Stripe error.

## Quotes and stored amounts

A quote does not change its amount. `taxTreatment` is `included` for an inclusive price, `added_at_checkout` for an exclusive price, and `none` when tax is off. After Checkout, the order and the receipt store the session subtotal, discount, tax, and total. Payment logs, orders, and purchases store `subtotalMinor`, `discountMinor`, `taxMinor`, `totalMinor`, `taxBehavior`, and `taxStatus` (`taxed`, `untaxed`, `not_applicable`, or `unknown`). When a reporting currency is configured, the total and the tax are both converted. Discovery reports the same treatment and says an SPT or MPP charge is a final amount with no tax added.

## Refunds

Invoice-backed refunds use the Refunds API and add a credit note that references that refund. Checkout payments with no invoice refund the PaymentIntent only. Payvora does not call the Tax reversal API. Refunded tax is taken from the Stripe object when it is present. When it is absent, Payvora stores a proportional estimate and marks it estimated.

## Turning tax on for an existing project

`payvora reconcile --json` reports active subscriptions whose automatic tax is off, synced prices whose Stripe `tax_behavior` is `unspecified`, and customers whose expanded `tax.automatic_tax` is `unrecognized_location`. A local empty tax behavior means "use the default". It is not the same as Stripe `unspecified`.

`payvora reconcile --apply` replaces an unspecified price by creating a new price and moving the lookup key. It does not enable tax on an existing subscription.

`--enable-tax-on-existing-subscriptions` is the only path that enables automatic tax on a subscription that does not already have it. The help text and the JSON `tax.notice` say that exclusive prices can change what existing customers pay. The flag applies even when the rest of reconcile is a dry run. Existing subscription items stay on their current price until the next plan change.

Subscription updates keep sending `automatic_tax[enabled]=true` only when Stripe already has it enabled. They never send `enabled=false`.

## Doctor

When `tax.mode` is `stripe_tax`, doctor adds these checks. Each warning stays `ok`, so the command still exits 0.

| Code | Fix |
| --- | --- |
| `TAX_SETTINGS_INACTIVE` | Activate Stripe Tax in the Stripe Dashboard |
| `TAX_HEAD_OFFICE_MISSING` | Add a head office address in Stripe Tax settings |
| `TAX_REGISTRATION_MISSING` | Add a tax registration in Stripe Tax settings |
| `TAX_BEHAVIOR_MISSING` | Set `stripe.tax.defaultTaxBehavior` to inclusive or exclusive |
| `TAX_PRICE_UNSPECIFIED` | Run `payvora reconcile --apply` to replace unspecified prices |
| `TAX_UNTAXED_CHARGE` | Review untaxed charges from the last 30 days |
| `TAX_MACHINE_CHARGE_UNTAXED` | SPT and MPP charges, including guest orders, credit packs, and first subscription periods, are not taxed. Use Checkout, or collect tax outside Payvora |

The decision record is [Tax scope](../../adr/0021-tax-scope.md).
