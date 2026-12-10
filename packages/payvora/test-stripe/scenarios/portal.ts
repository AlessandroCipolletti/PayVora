import { paidPlan, postJson, subscribe } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const portal: Scenario = {
  id: 'portal',
  description: 'The portal session URL blocks self-serve cancel and plan changes, and allows email and address updates.',
  features: ['catalog', 'subscriptions'],
  capabilities: ['billingPortal', 'billingPortalConfiguration'],
  realStripeMethods: ['createPortalSession'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const plan = await paidPlan(ctx, 'Portal plan', 2000, 1500)
    const accountId = ctx.ids.account('portal')
    await subscribe(ctx, accountId, plan.id)
    const opened = await postJson(ctx, '/v1/portal', accountId, {
      returnUrl: 'https://app.test/billing',
      features: { allowCancel: false, allowPlanSwitch: false, allowPaymentMethodUpdate: true, allowInvoiceHistory: true, allowCustomerUpdate: true },
    })
    const url = String(opened.json?.url ?? '')
    const configurationId = String(opened.json?.configurationId ?? '')
    const fields = await ctx.act.portalFields(configurationId)
    ctx.assert.equal(opened.status, 200)
    ctx.assert.match(url, /^https:\/\//)
    ctx.assert.match(url, /config=/)
    ctx.assert.equal(fields.allowCancel, false)
    ctx.assert.equal(fields.allowPlanSwitch, false)
    ctx.assert.ok(fields.customerUpdates.includes('email'))
    ctx.assert.ok(fields.customerUpdates.includes('address'))
  },
}
