import { disablePlannedFeature, paidPlan, rejectionCode, sendInvoiceContract } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

const current = 'catalog,subscriptions,custom-contracts,trials'

export const featureDisableBlocked: Scenario = {
  id: 'feature-disable-blocked',
  description: 'Disable is refused while a custom contract is active and while a trial is open.',
  features: ['catalog', 'subscriptions', 'custom-contracts', 'trials'],
  capabilities: ['customContracts', 'setupIntentTrials'],
  realStripeMethods: ['createCustomer', 'createSendInvoiceSubscription', 'createSetupIntent', 'retrieveSetupIntent', 'retrievePaymentMethod'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const plan = await paidPlan(ctx, 'Blocked plan', 2000, 1500)
    const contractAccount = ctx.ids.account('blocked-contract')
    const trialAccount = ctx.ids.account('blocked-trial')
    const contract = await sendInvoiceContract(ctx, contractAccount, { creditsPerPeriod: 0 })
    await ctx.act.payContract(contract.invoiceId, 'card')
    const opened = await ctx.payvora.trials.createSetupIntent({ accountId: trialAccount, targetPlanId: plan.id, targetInterval: 'month' })
    await ctx.act.confirmSetup(opened.setupIntentId, { funding: 'credit', fingerprint: 'fp_blocked' })
    await ctx.act.noteSetupSucceeded(opened.setupIntentId)
    await ctx.payvora.trials.start({ accountId: trialAccount, setupIntentId: opened.setupIntentId, trialCredits: 0, durationHours: 48, targetPlanId: plan.id, targetInterval: 'month' })
    const contracts = await disablePlannedFeature(ctx.databaseUrl, current, 'custom-contracts', false)
    ctx.assert.equal(contracts.blocked, true)
    ctx.assert.equal(contracts.liveState, 'Active custom contracts block disable.')
    ctx.assert.equal(contracts.changesDatabase, false)
    ctx.assert.ok(contracts.rows > 0)
    ctx.assert.equal(await rejectionCode(() => disablePlannedFeature(ctx.databaseUrl, current, 'custom-contracts', true)), 'INVALID_INPUT')
    ctx.assert.equal((await ctx.payvora.store.getCustomContract(contract.contractId))?.status, 'active')
    const trials = await disablePlannedFeature(ctx.databaseUrl, current, 'trials', false)
    ctx.assert.equal(trials.blocked, true)
    ctx.assert.equal(trials.liveState, 'Open trials block disable.')
    ctx.assert.equal(trials.changesDatabase, false)
    ctx.assert.ok(trials.rows > 0)
    ctx.assert.equal(await rejectionCode(() => disablePlannedFeature(ctx.databaseUrl, current, 'trials', true)), 'INVALID_INPUT')
    ctx.assert.equal((await ctx.payvora.store.getTrialBySetupIntent(opened.setupIntentId))?.status, 'active')
  },
}
