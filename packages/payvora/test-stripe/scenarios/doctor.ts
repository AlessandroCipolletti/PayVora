import type { Scenario } from '../types.js'

export const doctor: Scenario = {
  id: 'doctor',
  description: 'Doctor reports tax settings, registrations, the pinned API version, and the webhook event list.',
  features: ['core'],
  capabilities: ['doctor'],
  realStripeMethods: ['retrieveTaxSettings', 'listTaxRegistrations', 'listWebhookEndpoints'],
  revalidates: ['/v1/tax/settings', '/v1/tax/registrations'],
  requires: ['tax'],
  tier: 'api',
  backends: ['fake', 'stripe'],
  tax: { mode: 'stripe_tax', defaultTaxBehavior: 'exclusive' },
  async run(ctx) {
    const report = await ctx.payvora.doctor() as { ok: boolean; checks: Array<{ id: string; ok: boolean; detail?: string }> }
    ctx.assert.equal(report.ok, true)
    for (const id of ['tax_settings', 'tax_head_office', 'tax_registration', 'stripe_api_version', 'webhook_events']) {
      const check = report.checks.find((item) => item.id === id)
      ctx.assert.equal(check?.ok, true)
    }
    ctx.assert.equal(report.checks.find((item) => item.id === 'tax_settings')?.detail, 'active')
    ctx.assert.equal(report.checks.find((item) => item.id === 'stripe_api_version')?.detail, '2026-11-18.endive')
    const events = report.checks.find((item) => item.id === 'webhook_events')?.detail ?? ''
    for (const name of ['checkout.session.completed', 'payment_intent.*', 'charge.dispute.*', 'charge.refunded']) {
      ctx.assert.equal(events.includes(name), true)
    }
  },
}
