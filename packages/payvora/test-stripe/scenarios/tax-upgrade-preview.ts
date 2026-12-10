import { paidPlan, paymentIds, subscribeTaxed } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const taxUpgradePreview: Scenario = {
  id: 'tax-upgrade-preview',
  description: 'An upgrade preview includes tax and does not charge.',
  features: ['catalog', 'subscriptions'],
  capabilities: ['subscriptionUpgrade', 'automaticTax'],
  realStripeMethods: ['previewUpcomingInvoice'],
  revalidates: [],
  requires: ['tax'],
  tier: 'api',
  backends: ['fake', 'stripe'],
  tax: { mode: 'stripe_tax', defaultTaxBehavior: 'exclusive', defaultTaxCode: 'txcd_10000000' },
  async run(ctx) {
    const starter = await paidPlan(ctx, 'Preview starter', 2000, 1500)
    const pro = await paidPlan(ctx, 'Preview pro', 5000, 4000)
    const accountId = ctx.ids.account('tax-preview')
    await subscribeTaxed(ctx, accountId, starter.id)
    const before = await paymentIds(ctx, accountId, 'upgrade')
    const preview = await ctx.payvora.subscriptions.previewChange({ accountId, planId: pro.id, interval: 'month', prorationMode: 'none' })
    ctx.assert.ok(preview.tax > 0)
    ctx.assert.equal(preview.subtotal, 5000)
    ctx.assert.equal(preview.total, preview.subtotal - preview.discount + preview.tax)
    ctx.assert.equal(preview.amountDue, preview.total)
    ctx.assert.equal((await paymentIds(ctx, accountId, 'upgrade')).size, before.size)
    ctx.assert.equal((await ctx.payvora.accounts.get(accountId))?.planId, starter.id)
  },
}
