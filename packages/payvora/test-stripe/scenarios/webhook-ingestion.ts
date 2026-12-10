import { STRIPE_API_VERSION } from '../../dist/stripe/version.js'
import type { Scenario } from '../types.js'

export const webhookIngestion: Scenario = {
  id: 'webhook-ingestion',
  description: 'Accept a signed webhook once, reject a bad signature, and ignore invoice.paid while subscriptions are off.',
  features: ['core'],
  capabilities: ['webhookReplay', 'paymentIntentWebhook'],
  realStripeMethods: [],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const event = {
      id: ctx.ids.idempotency('pi-event'),
      object: 'event',
      api_version: STRIPE_API_VERSION,
      type: 'payment_intent.succeeded',
      data: { object: { id: `pi_${ctx.runId}`, object: 'payment_intent' } },
    }
    const first = await ctx.act.postWebhook(event)
    ctx.assert.equal(first.status, 200)
    ctx.assert.equal(first.json?.duplicate, false)
    const second = await ctx.act.postWebhook(event)
    ctx.assert.equal(second.status, 200)
    ctx.assert.equal(second.json?.duplicate, true)
    const forged = await fetch(`${ctx.http.baseUrl}/internal/webhooks/stripe`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'stripe-signature': 't=1,v1=deadbeef' },
      body: JSON.stringify({ ...event, id: ctx.ids.idempotency('forged') }),
    })
    ctx.assert.equal(forged.status, 400)
    const forgedBody = await forged.json() as { code?: string }
    ctx.assert.equal(forgedBody.code, 'WEBHOOK_SIGNATURE_INVALID')
    const invoice = await ctx.act.postWebhook({
      id: ctx.ids.idempotency('invoice-off'),
      object: 'event',
      api_version: STRIPE_API_VERSION,
      type: 'invoice.paid',
      data: { object: { id: `in_${ctx.runId}`, object: 'invoice' } },
    })
    ctx.assert.equal(invoice.status, 200)
    ctx.assert.equal(invoice.json?.ignored, true)
    ctx.assert.equal(await ctx.payvora.store.webhookInboxStatus(String(event.id)), 'handled')
    ctx.assert.equal(await ctx.payvora.store.webhookInboxStatus(ctx.ids.idempotency('invoice-off')), 'ignored')
    const replay = await ctx.act.postWebhook({
      id: ctx.ids.idempotency('invoice-off'),
      object: 'event',
      api_version: STRIPE_API_VERSION,
      type: 'invoice.paid',
      data: { object: { id: `in_${ctx.runId}`, object: 'invoice' } },
    })
    ctx.assert.equal(replay.json?.duplicate, true)
    const audit = await ctx.payvora.admin.listAudit()
    const uncorrelated = audit.items.filter((item: { action?: string }) => item.action === 'uncorrelated_payment_intent')
    ctx.assert.equal(uncorrelated.length, 1)
  },
}
