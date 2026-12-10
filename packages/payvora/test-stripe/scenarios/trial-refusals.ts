import { codeOf, paidPlan } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const trialRefusals: Scenario = {
  id: 'trial-refusals',
  description: 'A prepaid card, a reused fingerprint, and another customer’s card are refused.',
  features: ['catalog', 'subscriptions', 'credits', 'trials'],
  capabilities: ['setupIntentTrials'],
  realStripeMethods: ['retrievePaymentMethod'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  trialCardPolicy: true,
  async run(ctx) {
    const plan = await paidPlan(ctx, 'Refusal plan', 2000, 1500, 100)
    const prepaidId = ctx.ids.account('prepaid')
    const ownerId = ctx.ids.account('owner')
    const otherId = ctx.ids.account('other')
    const stripe = ctx.payvora.stripe
    if (!stripe) {
      throw new Error('Stripe is not configured')
    }
    const prepaid = await ctx.payvora.trials.createSetupIntent({ accountId: prepaidId, targetPlanId: plan.id, targetInterval: 'month' })
    await ctx.act.confirmSetup(prepaid.setupIntentId, { funding: 'prepaid', fingerprint: 'fp_prepaid' })
    ctx.assert.equal(await fundingOf(stripe, prepaid.setupIntentId), 'prepaid')
    ctx.assert.equal(await refusal(() => ctx.payvora.trials.start({ accountId: prepaidId, setupIntentId: prepaid.setupIntentId, trialCredits: 4, durationHours: 24, targetPlanId: plan.id, targetInterval: 'month' })), 'TRIAL_NOT_ALLOWED')
    ctx.assert.equal((await ctx.payvora.accounts.get(prepaidId))?.status ?? 'none', 'none')
    const first = await ctx.payvora.trials.createSetupIntent({ accountId: ownerId, targetPlanId: plan.id, targetInterval: 'month' })
    await ctx.act.confirmSetup(first.setupIntentId, { funding: 'credit', fingerprint: 'fp_shared' })
    ctx.assert.equal(await fundingOf(stripe, first.setupIntentId), 'credit')
    await ctx.payvora.trials.start({ accountId: ownerId, setupIntentId: first.setupIntentId, trialCredits: 4, durationHours: 24, targetPlanId: plan.id, targetInterval: 'month' })
    const reused = await ctx.payvora.trials.createSetupIntent({ accountId: otherId, targetPlanId: plan.id, targetInterval: 'month' })
    await ctx.act.confirmSetup(reused.setupIntentId, { funding: 'credit', fingerprint: 'fp_shared' })
    ctx.assert.equal(await refusal(() => ctx.payvora.trials.start({ accountId: otherId, setupIntentId: reused.setupIntentId, trialCredits: 4, durationHours: 24, targetPlanId: plan.id, targetInterval: 'month' })), 'TRIAL_NOT_ALLOWED')
    const foreign = await ctx.payvora.trials.createSetupIntent({ accountId: otherId, targetPlanId: plan.id, targetInterval: 'month' })
    await ctx.act.confirmSetup(foreign.setupIntentId, { funding: 'credit', fingerprint: 'fp_foreign' })
    ctx.assert.equal(await refusal(() => ctx.payvora.trials.replacePaymentMethod({ accountId: ownerId, setupIntentId: foreign.setupIntentId })), 'INVALID_INPUT')
  },
}

async function fundingOf(stripe: NonNullable<Parameters<Scenario['run']>[0]['payvora']['stripe']>, setupIntentId: string): Promise<string | null> {
  const intent = await stripe.retrieveSetupIntent(setupIntentId)
  if (!intent.paymentMethodId) {
    throw new Error('The confirmed setup has no payment method')
  }
  return (await stripe.retrievePaymentMethod(intent.paymentMethodId)).funding
}

async function refusal(run: () => Promise<unknown>): Promise<string> {
  try {
    await run()
    return ''
  } catch (error) {
    return codeOf(error)
  }
}
