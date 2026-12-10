import { paidPlan, subscribeTaxed } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const taxEnableExisting: Scenario = {
  id: 'tax-enable-existing',
  description: 'Only reconcile --apply --enable-tax-on-existing-subscriptions turns automatic tax on for a subscription that did not have it.',
  features: ['catalog', 'subscriptions'],
  capabilities: ['automaticTax'],
  realStripeMethods: ['enableSubscriptionAutomaticTax', 'retrieveSubscription'],
  revalidates: ['enable-tax-on-existing-subscriptions'],
  requires: ['tax'],
  tier: 'api',
  backends: ['fake', 'stripe'],
  tax: { mode: 'stripe_tax', defaultTaxBehavior: 'exclusive', defaultTaxCode: 'txcd_10000000' },
  async run(ctx) {
    const plan = await paidPlan(ctx, 'Existing tax plan', 2000, 1500)
    const accountId = ctx.ids.account('tax-existing')
    const started = await subscribeTaxed(ctx, accountId, plan.id)
    const subscriptionId = started.account.stripeSubscriptionId ?? ''
    ctx.assert.equal(await ctx.act.subscriptionChargesTax(subscriptionId), true)
    await ctx.act.clearAutomaticTax(subscriptionId)
    ctx.assert.equal(await ctx.act.subscriptionChargesTax(subscriptionId), false)
    const stripe = ctx.payvora.stripe
    if (!stripe) {
      throw new Error('Stripe is not configured')
    }
    const priceId = (await stripe.retrieveSubscription(subscriptionId)).items.data[0]?.price.id ?? ''
    const held = await ctx.payvora.reconcile({ dryRun: false })
    ctx.assert.equal(await ctx.act.subscriptionChargesTax(subscriptionId), false)
    ctx.assert.equal(held.findings.some((finding) => finding.code === 'SUBSCRIPTION_TAX_DISABLED'), true)
    const enabled = await ctx.payvora.reconcile({ dryRun: false, enableTaxOnExistingSubscriptions: true })
    ctx.assert.equal(enabled.tax?.notice, 'Exclusive prices can change what existing customers pay.')
    ctx.assert.equal(enabled.tax?.enableOnExistingSubscriptions, true)
    ctx.assert.equal(enabled.tax?.enabledSubscriptionIds.includes(subscriptionId), true)
    ctx.assert.equal(await ctx.act.subscriptionChargesTax(subscriptionId), true)
    ctx.assert.equal((await stripe.retrieveSubscription(subscriptionId)).items.data[0]?.price.id, priceId)
    const second = await ctx.payvora.reconcile({ dryRun: false, enableTaxOnExistingSubscriptions: true })
    ctx.assert.equal(second.tax?.enabledSubscriptionIds.includes(subscriptionId), false)
    await ctx.act.clearAutomaticTax(subscriptionId)
    const dry = await ctx.payvora.reconcile({ dryRun: true, enableTaxOnExistingSubscriptions: true })
    ctx.assert.equal(dry.dryRun, true)
    ctx.assert.equal(dry.tax?.notice, 'Exclusive prices can change what existing customers pay.')
    ctx.assert.equal(dry.tax?.enabledSubscriptionIds.includes(subscriptionId), true)
    ctx.assert.equal(await ctx.act.subscriptionChargesTax(subscriptionId), true)
    ctx.assert.equal((await stripe.retrieveSubscription(subscriptionId)).items.data[0]?.price.id, priceId)
  },
}
