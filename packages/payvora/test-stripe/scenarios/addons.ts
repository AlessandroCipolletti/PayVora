import { assertCharge, forAccount, invoiceWithTotal, paidPlan, paymentIds, paymentOf, subscribe, urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const addons: Scenario = {
  id: 'addons',
  description: 'Adding, resizing, and removing an add-on each prorates, and the add-on credits appear on the next renewal.',
  features: ['catalog', 'subscriptions', 'credits', 'addons'],
  capabilities: ['recurringAddons', 'creditLedger'],
  realStripeMethods: ['addSubscriptionItem', 'updateSubscriptionItem', 'deleteSubscriptionItem'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const plan = await paidPlan(ctx, 'Addon plan', 2000, 1500, 100)
    const accountId = ctx.ids.account('addon')
    const started = await subscribe(ctx, accountId, plan.id)
    ctx.clock.noteShortestInterval('month')
    const addon = await ctx.payvora.catalog.upsertAddon({ slug: ctx.ids.slug('priority'), name: 'Priority', creditsPerPeriod: 40, amountCents: 500, interval: 'month' })
    const checkoutAccount = ctx.ids.account('addon-checkout')
    const checkout = await ctx.payvora.checkout.createSubscription({
      accountId: checkoutAccount,
      planId: plan.id,
      billingInterval: 'month',
      addons: [{ addonId: addon.id, quantity: 1 }],
      ...urls,
    })
    await ctx.act.completeCheckout(checkout.id)
    ctx.assert.equal((await ctx.payvora.credits.getBalance(checkoutAccount)).available, 140)
    const attached = ctx.events.waitForEvent('subscription.addon_attached', forAccount(accountId), 15000)
    await ctx.payvora.subscriptions.attachAddon({ accountId, addonId: addon.id, quantity: 2, prorationMode: 'stripe_proration' })
    await attached
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 100)
    await invoiceWithTotal(ctx, accountId, 1000)
    await ctx.payvora.subscriptions.updateAddonQuantity({ accountId, addonId: addon.id, quantity: 3, prorationMode: 'stripe_proration' })
    await invoiceWithTotal(ctx, accountId, 500)
    await ctx.act.renew(started.stripeSubscriptionId ?? '')
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 320)
    assertCharge(ctx, await paymentOf(ctx, accountId, 'renewal'), 3500)
    const detached = ctx.events.waitForEvent('subscription.addon_detached', forAccount(accountId), 15000)
    await ctx.payvora.subscriptions.detachAddon({ accountId, addonId: addon.id, prorationMode: 'stripe_proration' })
    await detached
    await invoiceWithTotal(ctx, accountId, 0)
    const seen = await paymentIds(ctx, accountId, 'renewal')
    const before = (await ctx.payvora.credits.getBalance(accountId)).available
    await ctx.act.renew(started.stripeSubscriptionId ?? '')
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, before + 100)
    assertCharge(ctx, await paymentOf(ctx, accountId, 'renewal', seen), 2000)
  },
}
