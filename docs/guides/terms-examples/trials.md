# Trials

> **Example only. Not legal advice. No legal responsibility.**
>
> This file is an illustrative example for hosts that enable `trials`. It is not a terms of service, not a contract, and not legal advice. Payvora, its authors, and its maintainers accept no legal responsibility of any kind for this example, for how a host uses it, or for any terms the host publishes. A qualified lawyer must review the host's terms before they go live.

## What this covers

Two different mechanisms. The host must describe only the one it uses.

1. Card-required trial: collect a card with a SetupIntent, grant trial credits, then charge the target plan when the trial ends (`trials.start`, `convertNow`, `processDue`).
2. Stripe subscription trial: pass `trialPeriodDays` on subscription checkout. The subscription exists during the trial. There is no separate trial-credit grant unless the host also grants credits.

Requires `subscriptions`. Does not require `credits`, but trial credits need `credits`.

## Example wording for a card-required trial

A free trial is a short evaluation of a paid plan, not a separate free product, and not a promise that a trial is always available. To start it you must provide a valid card and complete any bank authentication. We do not charge the subscription price when the trial starts. By starting it, you authorize us to charge that card automatically when the trial ends, including when you are not in a checkout, for the plan and billing interval then in effect, unless you cancel first.

Before you confirm, we show the trial length, any trial credits, the target plan, the interval, and the price that will be charged if the trial converts. If the offer is one locked plan, you cannot pick another plan. If we let you choose, you may select only plans and intervals we mark as eligible. We may change or withdraw offers for people who have not started.

During the trial you can spend only the trial credits we granted, if we grant any. You do not receive the paid plan's full included credits until the trial converts. Trial credits are not cash, are not transferable, and do not remain after the trial ends, after you cancel, or after you convert. A trial does not by itself include every feature of the paid plan.

Unless you cancel or convert earlier, when the trial ends we try to start the paid subscription and charge the price then in effect, plus tax if our tax terms say so and Stripe can calculate it. A discount applies to that charge only if we showed it for your trial. We may email you before the end and if a charge fails. If a charge fails, we may retry. If your trial included a fallback plan, a later attempt may charge that plan instead. If we cannot collect payment, the paid subscription may not start and trial access may end. You can replace the card while the trial is open. You must keep a chargeable card on file.

You may cancel before conversion. Cancellation stops the scheduled charge. Unused trial credits expire. Canceling does not refund amounts that were never charged.

If we show an early-convert action, you may start the paid plan before the trial ends. That charges the plan price then, ends the free period, and does not credit back unused trial time. Unused trial credits do not carry over. The paid plan's included credits then follow the credit and subscription terms.

You may change the target plan during the trial only when your trial started as a choice of plans, we still allow the change, and the new plan and interval are eligible. A locked offer cannot be switched. Changing the target only changes what we will charge at the end. It does not start the paid plan early and it is not an upgrade or downgrade of a paid subscription.

We may limit who can start a trial, refuse some cards including prepaid cards, and refuse a repeat trial for the same person, email, card, guest session, or account. You may not open extra accounts to get another trial. Turning off new trials does not cancel a trial that already started.

After conversion you are on a paid subscription. The subscription, credit, renewal, cancellation, pack, and plan-change terms apply from then on.

A successful conversion charge is a paid charge. Our refund terms apply to it. The free trial does not create an extra refund right.

## Example wording for a Stripe subscription trial

If checkout says the subscription includes trial days, the subscription starts now and the first subscription charge waits until those days end, unless a paid item on the same checkout is due immediately. You still provide a payment method and authorize the charge when the trial days end, and the renewals after that. Cancel before the trial ends if you do not want that charge, using the cancellation control we provide. Trial days are not an extra credit balance unless we separately say we grant credits.

## Do not claim

Do not mix the two paragraphs if the host only implements one path. Payvora does not decide the host's trial length, credit grant, or eligibility rules.
