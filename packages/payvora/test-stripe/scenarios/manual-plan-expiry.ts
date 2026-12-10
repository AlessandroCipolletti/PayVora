import { codeOf } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const manualPlanExpiry: Scenario = {
  id: 'manual-plan-expiry',
  description: 'A manual plan returns the account to no plan when its clock time passes.',
  features: ['catalog', 'subscriptions', 'credits', 'custom-contracts'],
  capabilities: ['manualPlans'],
  realStripeMethods: [],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const accountId = ctx.ids.account('manual')
    await ctx.payvora.admin.assignManualPlan({ accountId, label: 'Partner', credits: 40, expiresAt: '2026-07-01T00:00:00.000Z', idempotencyKey: ctx.ids.idempotency('manual') })
    ctx.assert.equal((await ctx.payvora.accounts.get(accountId))?.manualPlanLabel, 'Partner')
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 40)
    await ctx.advanceClock(new Date('2026-07-02T00:00:00.000Z'))
    const expired = await ctx.payvora.accounts.get(accountId)
    ctx.assert.equal(expired?.status, 'none')
    ctx.assert.equal(expired?.manualPlanLabel, null)
    ctx.assert.equal(expired?.planId, null)
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 0)
    ctx.assert.equal(await refused(() => ctx.payvora.credits.tryDebit({ accountId, amount: 1, reason: 'after', idempotencyKey: ctx.ids.idempotency('after') })), 'INSUFFICIENT_CREDITS')
  },
}

async function refused(run: () => Promise<unknown>): Promise<string> {
  try {
    await run()
    return ''
  } catch (error) {
    return codeOf(error)
  }
}
