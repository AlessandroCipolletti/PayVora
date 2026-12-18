import { daysLater, forAccount, paidPlan, postJson, subscribe } from '../scenario-kit.js'
import type { Scenario, ScenarioContext } from '../types.js'

export const creditReservations: Scenario = {
  id: 'credit-reservations',
  description: 'Holds can be captured in full, in part, or above the hold, released, or returned when they expire.',
  features: ['catalog', 'subscriptions', 'credits', 'credit-reservations'],
  capabilities: ['creditReservations', 'creditLedger'],
  realStripeMethods: [],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const plan = await paidPlan(ctx, 'Hold plan', 2000, 1500, 100)
    const accountId = ctx.ids.account('holds')
    await subscribe(ctx, accountId, plan.id)
    ctx.clock.noteShortestInterval('month')

    const reserved = ctx.events.waitForEvent('credit.reserved', forAccount(accountId), 180000)
    const held = await postJson(ctx, `/v1/accounts/${accountId}/credits/reservations`, accountId, {
      amount: 30,
      reason: 'http-hold',
      idempotencyKey: ctx.ids.idempotency('http-hold'),
    })
    ctx.assert.equal((await reserved).data?.amount, 30)
    ctx.assert.equal(held.status, 201)
    const heldId = typeof held.json?.id === 'string' ? held.json.id : ''
    ctx.assert.ok(heldId)
    await expectBalance(ctx, accountId, 70, 30)
    const captured = ctx.events.waitForEvent('credit.captured', forAccount(accountId), 180000)
    await ctx.payvora.credits.capture({ reservationId: heldId, accountId, idempotencyKey: ctx.ids.idempotency('http-capture') })
    ctx.assert.equal((await captured).data?.amount, 30)
    await expectBalance(ctx, accountId, 70, 0)

    const partial = await ctx.payvora.credits.reserve({ accountId, amount: 40, reason: 'partial', idempotencyKey: ctx.ids.idempotency('partial') })
    await ctx.payvora.credits.capture({ reservationId: partial.id, accountId, actualAmount: 15, idempotencyKey: ctx.ids.idempotency('partial-capture') })
    await expectBalance(ctx, accountId, 55, 0)

    const over = await ctx.payvora.credits.reserve({ accountId, amount: 20, reason: 'over', idempotencyKey: ctx.ids.idempotency('over') })
    await ctx.payvora.credits.capture({ reservationId: over.id, accountId, actualAmount: 30, idempotencyKey: ctx.ids.idempotency('over-capture') })
    await expectBalance(ctx, accountId, 25, 0)

    const released = await ctx.payvora.credits.reserve({ accountId, amount: 10, reason: 'release', idempotencyKey: ctx.ids.idempotency('release') })
    await expectBalance(ctx, accountId, 15, 10)
    const returned = ctx.events.waitForEvent('credit.released', forAccount(accountId), 180000)
    await ctx.payvora.credits.release({ reservationId: released.id, accountId, reason: 'cancel', idempotencyKey: ctx.ids.idempotency('release-do') })
    ctx.assert.equal((await returned).data?.amount, 10)
    await expectBalance(ctx, accountId, 25, 0)

    await ctx.payvora.credits.reserve({ accountId, amount: 10, reason: 'expire', idempotencyKey: ctx.ids.idempotency('expire'), ttlSeconds: 60 })
    await expectBalance(ctx, accountId, 15, 10)
    const expired = ctx.events.waitForEvent('credit.reservation_expired', forAccount(accountId), 180000)
    await ctx.advanceClock(daysLater(ctx.clock.now(), 1))
    await expired
    await expectBalance(ctx, accountId, 25, 0)
  },
}

async function expectBalance(ctx: ScenarioContext, accountId: string, available: number, reserved: number): Promise<void> {
  const balance = await ctx.payvora.credits.getBalance(accountId)
  ctx.assert.equal(balance.available, available)
  ctx.assert.equal(balance.reserved, reserved)
}
