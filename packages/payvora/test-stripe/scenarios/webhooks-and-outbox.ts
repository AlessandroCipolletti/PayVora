import { PayvoraError } from '../../dist/errors.js'
import { STRIPE_API_VERSION } from '../../dist/stripe/version.js'
import { getJson, ownerHeaders, paidPlan, subscribe } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const webhooksAndOutbox: Scenario = {
  id: 'webhooks-and-outbox',
  description: 'Verify rotated v1 webhook signatures, failed webhook retry, domain events, and transactional outbox retry and dead-letter replay.',
  features: ['catalog', 'subscriptions', 'credits'],
  capabilities: ['domainEvents', 'transactionalOutbox', 'outboxRetry', 'outboxDeadLetter', 'webhookRetry', 'webhookSignatureRotation'],
  realStripeMethods: ['createCheckoutSession', 'retrieveSubscription'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const stripe = ctx.payvora.stripe
    if (!stripe) {
      throw new Error('Stripe is not configured')
    }
    const plan = await paidPlan(ctx, 'Webhook outbox plan', 2000, 1500, 100)
    const accountId = ctx.ids.account('wh-outbox')
    const account = await subscribe(ctx, accountId, plan.id)
    ctx.clock.noteShortestInterval('month')
    const subscriptionId = account.stripeSubscriptionId
    if (!subscriptionId) {
      throw new Error('Subscription was not started')
    }

    // 1. Webhook signature rotation: reject old-only signature, accept rotated multi-v1 header.
    const rotatedEvent = {
      id: ctx.ids.idempotency('rotated-inv-fail'),
      object: 'event',
      api_version: STRIPE_API_VERSION,
      type: 'invoice.payment_failed',
      data: {
        object: {
          id: `in_rot_${ctx.runId}`,
          object: 'invoice',
          subscription: subscriptionId,
          metadata: { accountId },
        },
      },
    }
    const wrongSig = await ctx.act.postRotatedWebhook(rotatedEvent, 'wrong_secret')
    ctx.assert.equal(wrongSig.status, 400)
    ctx.assert.equal(wrongSig.json?.code, 'WEBHOOK_SIGNATURE_INVALID')

    // 2. Domain events + transactional outbox retry (fail once, succeed on retry after backoff).
    let retryCalls = 0
    const retryHandler = async (event: { accountId?: string | null; data?: Record<string, unknown> }) => {
      if (event.accountId !== accountId || event.data?.invoiceId !== `in_rot_${ctx.runId}`) {
        return
      }
      retryCalls += 1
      if (retryCalls === 1) {
        throw new Error('transient outbox listener failure')
      }
    }
    ctx.payvora.events.on('invoice.payment_failed', retryHandler)
    try {
      const accepted = await ctx.act.postRotatedWebhook(rotatedEvent, 'rotated')
      ctx.assert.equal(accepted.status, 200)
      ctx.assert.equal(accepted.json?.duplicate, false)
      ctx.assert.equal(await ctx.payvora.store.webhookInboxStatus(String(rotatedEvent.id)), 'handled')
      ctx.assert.equal(retryCalls, 1)
      ctx.assert.equal((await ctx.payvora.store.outboxCounts()).pending, 1)

      await ctx.advanceClock(new Date(ctx.clock.now().getTime() + 2000))
      ctx.assert.equal(retryCalls, 2)
      ctx.assert.equal((await ctx.payvora.store.outboxCounts()).pending, 0)
      ctx.assert.equal((await ctx.payvora.store.outboxCounts()).dead, 0)
    } finally {
      ctx.payvora.events.off('invoice.payment_failed', retryHandler)
    }

    // 3. Webhook retry: fail processing once, confirm status='failed', then retry and succeed.
    const retryWebhookEvent = {
      id: ctx.ids.idempotency('webhook-retry-uncollectible'),
      object: 'event',
      api_version: STRIPE_API_VERSION,
      type: 'invoice.marked_uncollectible',
      data: {
        object: {
          id: `in_retry_${ctx.runId}`,
          object: 'invoice',
          subscription: subscriptionId,
          metadata: { accountId },
        },
      },
    }
    const originalRetrieve = stripe.retrieveSubscription.bind(stripe)
    let failedOnce = false
    stripe.retrieveSubscription = async (id: string) => {
      if (!failedOnce) {
        failedOnce = true
        throw new PayvoraError('STRIPE_ERROR', {}, 'temporary stripe outage')
      }
      return originalRetrieve(id)
    }
    try {
      const failedPost = await ctx.act.postWebhook(retryWebhookEvent)
      ctx.assert.equal(failedPost.status >= 500, true)
      ctx.assert.equal(await ctx.payvora.store.webhookInboxStatus(String(retryWebhookEvent.id)), 'failed')

      const retriedPost = await ctx.act.postWebhook(retryWebhookEvent)
      ctx.assert.equal(retriedPost.status, 200)
      ctx.assert.equal(retriedPost.json?.duplicate, false)
      ctx.assert.equal(await ctx.payvora.store.webhookInboxStatus(String(retryWebhookEvent.id)), 'handled')

      const dupPost = await ctx.act.postWebhook(retryWebhookEvent)
      ctx.assert.equal(dupPost.status, 200)
      ctx.assert.equal(dupPost.json?.duplicate, true)
    } finally {
      stripe.retrieveSubscription = originalRetrieve
    }

    // 4. Outbox dead-letter and HTTP replay.
    let shouldFail = true
    let replayedDelivered = false
    const deadInvoiceId = `in_dead_${ctx.runId}`
    const deadHandler = async (event: { accountId?: string | null; data?: Record<string, unknown> }) => {
      if (event.accountId !== accountId || event.data?.invoiceId !== deadInvoiceId) {
        return
      }
      if (shouldFail) {
        throw new Error('permanent outbox listener failure')
      }
      replayedDelivered = true
    }
    ctx.payvora.events.on('invoice.payment_failed', deadHandler)
    try {
      const deadWebhook = await ctx.act.postWebhook({
        id: ctx.ids.idempotency('dead-letter-event'),
        object: 'event',
        api_version: STRIPE_API_VERSION,
        type: 'invoice.payment_failed',
        data: {
          object: {
            id: deadInvoiceId,
            object: 'invoice',
            subscription: subscriptionId,
            metadata: { accountId },
          },
        },
      })
      ctx.assert.equal(deadWebhook.status, 200)

      for (let step = 0; step < 8; step += 1) {
        const counts = await ctx.payvora.store.outboxCounts()
        if (counts.dead > 0) {
          break
        }
        await ctx.advanceClock(new Date(ctx.clock.now().getTime() + 2000 * (2 ** step)))
      }

      ctx.assert.equal((await ctx.payvora.store.outboxCounts()).dead, 1)
      const dryRun = await ctx.events.runReconcile({ dryRun: true }) as { findings: Array<{ code: string }> }
      ctx.assert.equal(dryRun.findings.some((finding) => finding.code === 'DEAD_LETTER_OUTBOX'), true)

      const deadLettersResponse = await getJson(ctx, '/v1/admin/outbox/dead-letters', accountId, 'admin')
      ctx.assert.equal(deadLettersResponse.status, 200)
      const items = Array.isArray(deadLettersResponse.json?.items) ? deadLettersResponse.json.items as Array<{ id: string }> : []
      ctx.assert.equal(items.length, 1)
      const deadId = items[0]!.id

      shouldFail = false
      const replayResponse = await fetch(`${ctx.http.baseUrl}/v1/admin/outbox/${deadId}/replay`, {
        method: 'POST',
        headers: ownerHeaders(accountId, 'admin'),
      })
      ctx.assert.equal(replayResponse.status, 200)
      const replayJson = await replayResponse.json() as { id?: string; outcome?: string }
      ctx.assert.equal(replayJson.id, deadId)
      ctx.assert.equal(replayJson.outcome, 'published')
      ctx.assert.equal(replayedDelivered, true)
      ctx.assert.equal((await ctx.payvora.store.outboxCounts()).dead, 0)
    } finally {
      ctx.payvora.events.off('invoice.payment_failed', deadHandler)
    }
  },
}
