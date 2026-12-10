import { paidPlan } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

const hour = 60 * 60 * 1000

export const trialFailures: Scenario = {
  id: 'trial-failures',
  description: 'A soft decline retries onto the step-down plan, a hard decline stops, and the third failed setup is canceled.',
  features: ['catalog', 'subscriptions', 'credits', 'trials'],
  capabilities: ['setupIntentTrials'],
  realStripeMethods: ['cancelSetupIntent'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const plan = await paidPlan(ctx, 'Failure plan', 2000, 1500, 100)
    const smaller = await paidPlan(ctx, 'Step down', 900, 700, 30)
    const softId = ctx.ids.account('soft')
    await ctx.act.armTrialCharges(['soft', 'soft', 'paid'])
    const soft = await ctx.payvora.trials.createSetupIntent({ accountId: softId, targetPlanId: plan.id, targetInterval: 'month' })
    await ctx.act.confirmSetup(soft.setupIntentId, ctx.stripeBackend.kind === 'stripe' ? { funding: 'insufficient' } : { funding: 'credit', fingerprint: 'fp_soft' })
    await ctx.payvora.trials.start({ accountId: softId, setupIntentId: soft.setupIntentId, trialCredits: 5, durationHours: 1, targetPlanId: plan.id, targetInterval: 'month', stepDownPlanId: smaller.id })
    await ctx.advanceClock(new Date(ctx.clock.now().getTime() + 2 * hour))
    ctx.assert.equal((await ctx.payvora.accounts.get(softId))?.status, 'trialing')
    await ctx.advanceClock(new Date(ctx.clock.now().getTime() + 25 * hour))
    ctx.assert.equal((await ctx.payvora.accounts.get(softId))?.status, 'trialing')
    if (ctx.stripeBackend.kind === 'stripe') {
      const visa = await ctx.payvora.trials.createSetupIntent({ accountId: softId, targetPlanId: plan.id, targetInterval: 'month' })
      await ctx.act.confirmSetup(visa.setupIntentId, { funding: 'credit' })
      await ctx.payvora.trials.replacePaymentMethod({ accountId: softId, setupIntentId: visa.setupIntentId })
    }
    await ctx.advanceClock(new Date(ctx.clock.now().getTime() + 49 * hour))
    const converted = await ctx.payvora.accounts.get(softId)
    ctx.assert.equal(converted?.status, 'active')
    ctx.assert.equal(converted?.planId, smaller.id)
    ctx.assert.equal((await ctx.payvora.credits.getBalance(softId)).available, 30)

    const hardId = ctx.ids.account('hard')
    await ctx.act.armTrialCharges(['hard'])
    const hard = await ctx.payvora.trials.createSetupIntent({ accountId: hardId, targetPlanId: plan.id, targetInterval: 'month' })
    await ctx.act.confirmSetup(hard.setupIntentId, ctx.stripeBackend.kind === 'stripe' ? { funding: 'hard' } : { funding: 'credit', fingerprint: 'fp_hard' })
    await ctx.payvora.trials.start({ accountId: hardId, setupIntentId: hard.setupIntentId, trialCredits: 5, durationHours: 1, targetPlanId: plan.id, targetInterval: 'month' })
    await ctx.advanceClock(new Date(ctx.clock.now().getTime() + 2 * hour))
    ctx.assert.equal((await ctx.payvora.accounts.get(hardId))?.status, 'none')
    const stopped = await ctx.payvora.trials.processDue()
    ctx.assert.equal(stopped.failed.length, 0)

    const probeId = ctx.ids.account('probe')
    const intents: string[] = []
    for (let index = 0; index < 3; index += 1) {
      const attempt = await ctx.payvora.trials.createSetupIntent({ accountId: probeId, targetPlanId: plan.id, targetInterval: 'month' })
      intents.push(attempt.setupIntentId)
      await ctx.act.failSetup(attempt.setupIntentId)
    }
    const stripe = ctx.payvora.stripe
    if (!stripe) {
      throw new Error('Stripe is not configured')
    }
    ctx.assert.equal((await stripe.retrieveSetupIntent(intents[2]!)).status, 'canceled')
    ctx.assert.equal(await refused(() => ctx.payvora.trials.createSetupIntent({ accountId: probeId, targetPlanId: plan.id, targetInterval: 'month' })), 'TRIAL_NOT_ALLOWED')
  },
}

async function refused(run: () => Promise<unknown>): Promise<string> {
  try {
    await run()
    return ''
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : ''
    return code
  }
}
