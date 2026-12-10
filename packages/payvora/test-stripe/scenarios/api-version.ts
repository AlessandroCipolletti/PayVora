import { STRIPE_API_VERSION } from '../../dist/stripe/version.js'
import type { Scenario } from '../types.js'

export const apiVersion: Scenario = {
  id: 'api-version',
  description: 'Every captured Stripe request uses the pinned API version, and a mismatched event asks for the sandbox default.',
  features: ['core'],
  capabilities: ['stripeHttpClient'],
  realStripeMethods: ['createCustomer'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const accountId = ctx.ids.account('version')
    await ctx.payvora.accounts.ensure(accountId)
    await ctx.payvora.accounts.listTaxIds(accountId)
    if (ctx.stripeBackend.kind === 'stripe') {
      ctx.assert.ok(ctx.act.versions().length > 0)
    }
    for (const version of ctx.act.versions()) {
      ctx.assert.equal(version, STRIPE_API_VERSION)
    }
    const mismatched = await ctx.act.postWebhook({
      id: ctx.ids.idempotency('old-version'),
      object: 'event',
      api_version: '2020-08-27',
      type: 'payment_intent.succeeded',
      data: { object: { id: `pi_${ctx.runId}_old`, object: 'payment_intent' } },
    })
    ctx.assert.equal(mismatched.status, 500)
    ctx.assert.equal(mismatched.text.includes('Set the sandbox default API version to 2026-11-18.endive.'), true)
    ctx.act.takeVersionError()
    const accepted = await ctx.act.postWebhook({
      id: ctx.ids.idempotency('current-version'),
      object: 'event',
      api_version: STRIPE_API_VERSION,
      type: 'payment_intent.succeeded',
      data: { object: { id: `pi_${ctx.runId}_current`, object: 'payment_intent' } },
    })
    ctx.assert.equal(accepted.status, 200)
  },
}
