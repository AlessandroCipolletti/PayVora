import { assertCharge, daysLater, getJson, ownerHeaders, paidPlan, paymentOf, rejectionCode, subscribe } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const spendingLimits: Scenario = {
  id: 'spending-limits',
  description: 'Enforce daily, weekly, and monthly spending limits on debits and reservations for an active Stripe-backed subscription account.',
  features: ['catalog', 'subscriptions', 'credits', 'credit-reservations'],
  capabilities: ['spendingLimits'],
  realStripeMethods: ['createCheckoutSession'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const plan = await paidPlan(ctx, 'Limit plan', 2000, 1500, 500)
    const accountId = ctx.ids.account('limits')
    await subscribe(ctx, accountId, plan.id)
    ctx.clock.noteShortestInterval('month')

    const initial = await paymentOf(ctx, accountId, 'initial')
    assertCharge(ctx, initial, 2000)

    // Daily limit over HTTP
    const setDaily = await fetch(`${ctx.http.baseUrl}/v1/accounts/${accountId}/spending-limit`, {
      method: 'PUT',
      headers: ownerHeaders(accountId),
      body: JSON.stringify({ credits: 50, period: 'day' }),
    })
    ctx.assert.equal(setDaily.status, 200)
    const dailyUsage = await getJson(ctx, `/v1/accounts/${accountId}/spending-limit`, accountId)
    ctx.assert.equal(dailyUsage.status, 200)
    ctx.assert.equal(dailyUsage.json?.credits, 50)
    ctx.assert.equal(dailyUsage.json?.period, 'day')
    ctx.assert.equal(dailyUsage.json?.used, 0)
    ctx.assert.equal(dailyUsage.json?.remaining, 50)

    await ctx.payvora.credits.tryDebit({ accountId, amount: 30, reason: 'daily-debit', idempotencyKey: ctx.ids.idempotency('daily-debit') })
    const hold = await ctx.payvora.credits.reserve({ accountId, amount: 15, reason: 'daily-hold', idempotencyKey: ctx.ids.idempotency('daily-hold') })
    const afterHold = await ctx.payvora.accounts.getSpendingLimitUsage(accountId)
    ctx.assert.equal(afterHold.used, 45)
    ctx.assert.equal(afterHold.remaining, 5)

    ctx.assert.equal(await rejectionCode(() => ctx.payvora.credits.tryDebit({
      accountId,
      amount: 10,
      reason: 'over-daily-debit',
      idempotencyKey: ctx.ids.idempotency('over-daily-debit'),
    })), 'SPENDING_LIMIT_REACHED')
    ctx.assert.equal(await rejectionCode(() => ctx.payvora.credits.reserve({
      accountId,
      amount: 10,
      reason: 'over-daily-hold',
      idempotencyKey: ctx.ids.idempotency('over-daily-hold'),
    })), 'SPENDING_LIMIT_REACHED')

    await ctx.payvora.credits.release({
      reservationId: hold.id,
      accountId,
      reason: 'free-limit',
      idempotencyKey: ctx.ids.idempotency('daily-release'),
    })
    await ctx.payvora.credits.tryDebit({ accountId, amount: 15, reason: 'daily-debit-2', idempotencyKey: ctx.ids.idempotency('daily-debit-2') })
    ctx.assert.equal((await ctx.payvora.accounts.getSpendingLimitUsage(accountId)).remaining, 5)

    // Advance 2 days so the daily window resets
    await ctx.advanceClock(daysLater(ctx.clock.now(), 2))
    ctx.assert.equal((await ctx.payvora.accounts.getSpendingLimitUsage(accountId)).used, 0)
    await ctx.payvora.credits.tryDebit({ accountId, amount: 20, reason: 'next-day-debit', idempotencyKey: ctx.ids.idempotency('next-day-debit') })

    // Weekly limit: 20 already spent this week
    await ctx.payvora.accounts.setSpendingLimit({ accountId, credits: 30, period: 'week' })
    ctx.assert.equal(await rejectionCode(() => ctx.payvora.credits.tryDebit({
      accountId,
      amount: 15,
      reason: 'over-weekly',
      idempotencyKey: ctx.ids.idempotency('over-weekly'),
    })), 'SPENDING_LIMIT_REACHED')

    // Advance 8 days so the weekly window resets
    await ctx.advanceClock(daysLater(ctx.clock.now(), 8))
    ctx.assert.equal((await ctx.payvora.accounts.getSpendingLimitUsage(accountId)).used, 0)

    // Monthly limit with reservation capture
    const monthlyUsage = await ctx.payvora.accounts.setSpendingLimit({ accountId, credits: 100, period: 'month' })
    const monthlyRemaining = monthlyUsage.remaining ?? 0
    ctx.assert.ok(monthlyRemaining > 0)
    const monthHold = await ctx.payvora.credits.reserve({ accountId, amount: monthlyRemaining, reason: 'month-hold', idempotencyKey: ctx.ids.idempotency('month-hold') })
    ctx.assert.equal(await rejectionCode(() => ctx.payvora.credits.tryDebit({
      accountId,
      amount: 1,
      reason: 'over-monthly',
      idempotencyKey: ctx.ids.idempotency('over-monthly'),
    })), 'SPENDING_LIMIT_REACHED')
    await ctx.payvora.credits.capture({
      reservationId: monthHold.id,
      accountId,
      idempotencyKey: ctx.ids.idempotency('month-capture'),
    })
    ctx.assert.equal((await ctx.payvora.accounts.getSpendingLimitUsage(accountId)).remaining, 0)

    // Advance 32 days into the next calendar month so the monthly window resets
    await ctx.advanceClock(daysLater(ctx.clock.now(), 32))
    ctx.assert.equal((await ctx.payvora.accounts.getSpendingLimitUsage(accountId)).used, 0)
    await ctx.payvora.credits.tryDebit({ accountId, amount: 10, reason: 'next-month-debit', idempotencyKey: ctx.ids.idempotency('next-month-debit') })

    // Clear limit
    const cleared = await ctx.payvora.accounts.setSpendingLimit({ accountId, credits: null })
    ctx.assert.equal(cleared.credits, null)
    ctx.assert.equal(cleared.period, null)
    ctx.assert.equal(cleared.remaining, null)
  },
}
