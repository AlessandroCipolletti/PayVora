import { PayvoraError } from '../errors.js'
import type { Payvora } from '../server/payvora.js'
import { createTestPayvora } from '../testing/index.js'

const URLS = { successUrl: 'https://app.test/success', cancelUrl: 'https://app.test/cancel' }

async function guestService(payvora: Payvora) {
  await payvora.registerService({
    id: 'doc',
    version: '1.0',
    description: 'Document',
    inputSchema: { type: 'object', additionalProperties: true },
    pricing: { type: 'fixed', amountMinor: 500, currency: 'usd' },
    fulfillment: { mode: 'sync', handler: async () => ({ ok: true }) },
  })
}

export async function runScenario(name: string): Promise<{ ok: true; scenario: string }> {
  if (name === 'guest-checkout') {
    const { payvora, stripe } = await createTestPayvora()
    try {
      await guestService(payvora)
      const quote = await payvora.quotes.create({ serviceId: 'doc', input: { name: 'guest' } })
      const order = await payvora.orders.create({ quoteId: quote.id, idempotencyKey: 'scenario-order' })
      const session = await payvora.orders.payCheckout({ orderId: order.orderId, accessToken: order.accessToken!, ...URLS, idempotencyKey: 'scenario-pay' })
      if (!session.url?.includes('checkout.stripe.test')) throw new PayvoraError('INVALID_INPUT', {}, 'Checkout URL missing')
      await payvora.webhooks.handleEvent(stripe.completeCheckout(session.sessionId))
      const paid = await payvora.orders.get({ orderId: order.orderId, accessToken: order.accessToken! })
      if (paid.paymentStatus !== 'paid') throw new PayvoraError('INVALID_INPUT', {}, 'Order was not paid')
      return { ok: true, scenario: name }
    } finally {
      await payvora.close()
    }
  }
  if (name === 'spt') {
    const { payvora, stripe } = await createTestPayvora()
    try {
      await guestService(payvora)
      const quote = await payvora.quotes.create({ serviceId: 'doc', input: { name: 'spt' } })
      const order = await payvora.orders.create({ quoteId: quote.id, idempotencyKey: 'scenario-spt-order' })
      const paid = await payvora.orders.paySpt({
        orderId: order.orderId,
        accessToken: order.accessToken!,
        sharedPaymentToken: stripe.grantSpt({ amountCap: 500, currency: 'usd', profileId: 'profile_test' }),
        idempotencyKey: 'scenario-spt',
      })
      if (paid.paymentStatus !== 'paid') throw new PayvoraError('INVALID_INPUT', {}, 'SPT did not pay')
      return { ok: true, scenario: name }
    } finally {
      await payvora.close()
    }
  }
  if (name === 'mpp') {
    const { payvora, stripe } = await createTestPayvora()
    try {
      await guestService(payvora)
      const quote = await payvora.quotes.create({ serviceId: 'doc', input: { name: 'mpp' } })
      const order = await payvora.orders.create({ quoteId: quote.id, idempotencyKey: 'scenario-mpp-order' })
      const challenge = await payvora.orders.payMpp({ orderId: order.orderId, accessToken: order.accessToken! })
      if (challenge.status !== 402) throw new PayvoraError('INVALID_INPUT', {}, 'Expected a challenge')
      const credential = stripe.issueMppCredential(challenge.challengeId, challenge.amountMinor, challenge.currency, 'profile_test')
      const paid = await payvora.orders.payMpp({ orderId: order.orderId, accessToken: order.accessToken!, challengeId: challenge.challengeId, paymentCredential: credential })
      if (paid.status !== 200) throw new PayvoraError('INVALID_INPUT', {}, 'MPP did not pay')
      return { ok: true, scenario: name }
    } finally {
      await payvora.close()
    }
  }
  if (name === 'channel-conflict') {
    const { payvora, stripe } = await createTestPayvora()
    try {
      await guestService(payvora)
      const quote = await payvora.quotes.create({ serviceId: 'doc', input: { name: 'conflict' } })
      const order = await payvora.orders.create({ quoteId: quote.id, idempotencyKey: 'scenario-conflict-order' })
      await payvora.orders.payCheckout({ orderId: order.orderId, accessToken: order.accessToken!, ...URLS, idempotencyKey: 'scenario-conflict-pay' })
      try {
        await payvora.orders.paySpt({
          orderId: order.orderId,
          accessToken: order.accessToken!,
          sharedPaymentToken: stripe.grantSpt({ amountCap: 500, currency: 'usd', profileId: 'profile_test' }),
          idempotencyKey: 'scenario-conflict-spt',
        })
        throw new PayvoraError('INVALID_INPUT', {}, 'Expected CHANNEL_CONFLICT')
      } catch (error) {
        if (!(error instanceof PayvoraError) || error.code !== 'CHANNEL_CONFLICT') throw error
      }
      return { ok: true, scenario: name }
    } finally {
      await payvora.close()
    }
  }
  if (name === 'credit-debit') {
    const { payvora } = await createTestPayvora()
    try {
      await payvora.credits.grant({ accountId: 'acct_scenario', amount: 100, reason: 'seed', idempotencyKey: 'scenario-grant' })
      const debited = await payvora.credits.tryDebit({ accountId: 'acct_scenario', amount: 10, reason: 'use', idempotencyKey: 'scenario-debit' })
      if (debited.balanceAfter !== 90) throw new PayvoraError('INVALID_INPUT', {}, 'Debit balance mismatch')
      return { ok: true, scenario: name }
    } finally {
      await payvora.close()
    }
  }
  throw new PayvoraError('INVALID_INPUT', { scenario: name }, `Unknown scenario ${name}`)
}

export const SCENARIOS = ['guest-checkout', 'spt', 'mpp', 'channel-conflict', 'credit-debit'] as const
