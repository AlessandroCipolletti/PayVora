import { forAccount, paidPlan } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const cardTrial: Scenario = {
  id: 'card-trial',
  description: 'A card trial confirms later, caps the trial lot, reminds the account, and converts off session.',
  features: ['catalog', 'subscriptions', 'credits', 'trials'],
  capabilities: ['setupIntentTrials'],
  realStripeMethods: ['createSetupIntent', 'retrieveSetupIntent'],
  revalidates: ['mandate_data'],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const accountId = ctx.ids.account('card-trial')
    const plan = await paidPlan(ctx, 'Card trial', 2000, 1500, 100)
    const opened = await ctx.payvora.trials.createSetupIntent({ accountId, targetPlanId: plan.id, targetInterval: 'month', mandateOptions: { customer_acceptance: { type: 'online' } } })
    const stripe = ctx.payvora.stripe
    if (!stripe) {
      throw new Error('Stripe is not configured')
    }
    ctx.assert.ok(opened.clientSecret)
    ctx.assert.equal((await stripe.retrieveSetupIntent(opened.setupIntentId)).status, 'requires_payment_method')
    await ctx.act.confirmSetup(opened.setupIntentId, { funding: 'credit', fingerprint: 'fp_card' })
    await ctx.act.noteSetupSucceeded(opened.setupIntentId)
    ctx.assert.equal((await stripe.retrieveSetupIntent(opened.setupIntentId)).status, 'succeeded')
    await ctx.payvora.trials.start({ accountId, setupIntentId: opened.setupIntentId, trialCredits: 12, durationHours: 48, targetPlanId: plan.id, targetInterval: 'month' })
    const during = await ctx.payvora.accounts.get(accountId)
    ctx.assert.equal(during?.status, 'trialing')
    ctx.assert.equal(during?.stripeSubscriptionId, null)
    ctx.assert.equal(during?.activeTrial?.status, 'active')
    ctx.assert.equal(during?.activeTrial?.targetPlanId, plan.id)
    ctx.assert.equal(during?.activeTrial?.targetPlanName, 'Card trial')
    ctx.assert.equal(during?.activeTrial?.hasPaymentMethod, true)
    const open = await ctx.payvora.trials.getForAccount(accountId)
    ctx.assert.equal(open?.id, during?.activeTrial?.id)
    ctx.assert.equal(open?.status, 'active')
    ctx.assert.equal(open?.targetPlanName, 'Card trial')
    const current = await fetch(`${ctx.http.baseUrl}/v1/trials/current`, { headers: { 'x-payvora-account': accountId, 'x-payvora-role': 'owner' } })
    ctx.assert.equal(current.status, 200)
    const body = await current.json() as { trial: { id?: string; status?: string; hasPaymentMethod?: boolean } | null }
    ctx.assert.equal(body.trial?.id, open?.id)
    ctx.assert.equal(body.trial?.status, 'active')
    ctx.assert.equal(body.trial?.hasPaymentMethod, true)
    ctx.assert.equal(JSON.stringify(body).includes('paymentMethodId'), false)
    const balance = await ctx.payvora.credits.getBalance(accountId)
    ctx.assert.equal(balance.available, 12)
    ctx.assert.equal(balance.byBucket.trial, 12)
    const reminder = ctx.events.waitForEvent('trial.reminder_due', forAccount(accountId), 15000)
    await ctx.payvora.trials.processDue({ reminderLeadHours: 72 })
    await reminder
    await ctx.advanceClock(new Date(ctx.clock.now().getTime() + 49 * 60 * 60 * 1000))
    const converted = await ctx.payvora.accounts.get(accountId)
    ctx.assert.equal(converted?.status, 'active')
    ctx.assert.equal(converted?.planId, plan.id)
    ctx.assert.equal(converted?.activeTrial, null)
    ctx.assert.equal(await ctx.payvora.trials.getForAccount(accountId), null)
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 100)
  },
}
