import { paidPlan, paymentOf, subscribeTaxed } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const taxSubscriptionRenewal: Scenario = {
  id: 'tax-subscription-renewal',
  description: 'A subscription created with automatic tax is taxed on creation and renewal, and the schedule keeps automatic tax.',
  features: ['catalog', 'subscriptions'],
  capabilities: ['automaticTax', 'scheduledDowngrade'],
  realStripeMethods: ['createSubscriptionSchedule', 'retrieveInvoice'],
  revalidates: [],
  requires: ['tax'],
  tier: 'api',
  backends: ['fake', 'stripe'],
  tax: { mode: 'stripe_tax', defaultTaxBehavior: 'exclusive', defaultTaxCode: 'txcd_10000000' },
  async run(ctx) {
    const high = await paidPlan(ctx, 'Taxed high', 4000, 3000)
    const low = await paidPlan(ctx, 'Taxed low', 2000, 1500)
    const accountId = ctx.ids.account('tax-renew')
    const started = await subscribeTaxed(ctx, accountId, high.id)
    ctx.assert.equal(await ctx.act.subscriptionChargesTax(started.account.stripeSubscriptionId ?? ''), true)
    const created = await paymentOf(ctx, accountId, 'initial')
    const session = await ctx.act.sessionAmounts(started.sessionId)
    ctx.assert.equal(created.subtotalMinor, session.subtotal)
    ctx.assert.equal(created.discountMinor, session.discount)
    ctx.assert.equal(created.taxMinor, session.tax)
    ctx.assert.equal(created.totalMinor, session.total)
    ctx.assert.equal(created.taxStatus, 'taxed')
    ctx.assert.equal(created.taxBehavior, 'exclusive')
    ctx.assert.ok((created.taxMinor ?? 0) > 0)
    ctx.assert.equal(created.totalMinor, (created.subtotalMinor ?? 0) - (created.discountMinor ?? 0) + (created.taxMinor ?? 0))
    await ctx.act.renew(started.account.stripeSubscriptionId ?? '')
    const renewal = await paymentOf(ctx, accountId, 'renewal')
    const stripe = ctx.payvora.stripe
    if (!stripe || !renewal.providerObjectId) {
      throw new Error('The renewal invoice was not recorded')
    }
    const invoice = await stripe.retrieveInvoice(renewal.providerObjectId)
    ctx.assert.equal(renewal.subtotalMinor, invoice.subtotal)
    ctx.assert.equal(renewal.discountMinor, invoice.discount)
    ctx.assert.equal(renewal.taxMinor, invoice.tax)
    ctx.assert.equal(renewal.totalMinor, invoice.total)
    ctx.assert.equal(renewal.taxStatus, 'taxed')
    ctx.assert.equal(renewal.taxBehavior, 'exclusive')
    ctx.assert.ok((renewal.taxMinor ?? 0) > 0)
    const scheduled = await ctx.payvora.subscriptions.change({ accountId, planId: low.id, billingInterval: 'month', intent: 'downgrade' })
    const scheduleId = (await ctx.payvora.accounts.get(accountId))?.stripeScheduleId ?? ''
    ctx.assert.equal(scheduled.kind, 'scheduled')
    ctx.assert.equal(await ctx.act.scheduleChargesTax(scheduleId), true)
  },
}
