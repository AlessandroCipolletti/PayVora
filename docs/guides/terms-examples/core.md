# Core payments, accounts, refunds, and tax

> **Example only. Not legal advice. No legal responsibility.**
>
> This file is an illustrative example of topics a host may want to cover when it runs Payvora at all. Core is always on. It is not a terms of service, not a contract, and not legal advice. Payvora, its authors, and its maintainers accept no legal responsibility of any kind for this example, for how a host uses it, or for any terms the host publishes. Laws differ by country, product, and customer. A qualified lawyer must review the host's terms before they go live. Do not copy this file into production terms without that review.
>
> Payvora is a library. It is not the merchant of record and not a party to the customer's contract. The host sells on its own Stripe account.

## What this covers

Accounts, payment logs, Stripe webhooks, invoices, customer tax IDs, admin refunds, disputes, account blocks, and the host's tax setting. Payvora never calculates tax itself.

## Example wording

You buy from us, not from Payvora. Charges are processed by Stripe on our Stripe account. Stripe's terms and the card network's rules also apply. We decide which products, prices, and currencies we offer. Prices are shown before you pay, in the currency of that price.

Your billing subject is the account our application assigns. We may refuse, block, or unblock an account, including for suspected fraud, abuse, or non-payment. A block can stop new purchases and use of paid features.

We may refund a charge, in whole or in part, when we choose to or when the law requires it. A refund is not automatic because a feature failed, because you changed your mind, or because you did not use what you bought, except where these terms or mandatory law say otherwise. Card disputes and chargebacks are handled through Stripe and your bank. A lost dispute can reverse the payment. If we granted credits or access for that payment, we may remove the unused portion or record the shortfall as described in the credit terms, if credits are part of your plan.

We may show invoices for charges on your account. If we collect a tax ID, you are responsible for giving a valid one. We may refuse a tax ID Stripe rejects.

If we turn tax calculation off, the price you are shown is the amount we charge, and you are responsible for any tax you owe outside the checkout. If we turn Stripe Tax on, Stripe calculates tax from the location and registration information available to it. Tax may be added on top of the catalog price, or included in it, as we disclose for that price. If Stripe cannot calculate tax, we may refuse the charge rather than complete it without tax. We do not use Stripe Managed Payments. Some payment paths, including a shared-payment-token or machine-payment charge, are a final amount and do not add tax on that charge. Later subscription renewals can still be taxed when Stripe Tax is on and Stripe knows the customer location.

We do not guarantee that a webhook, a retry, or a background job will run at a particular second. A successful Stripe charge is still a charge even if our application is slow to show it. You must keep your email and payment method current. We may send service messages about payments, failures, and renewals.

## Do not claim

Do not say Payvora is the seller, holds customer funds, or provides its own customer accounts. Do not say Payvora computes tax. Do not promise a refund policy Payvora does not enforce. The host decides refunds.
