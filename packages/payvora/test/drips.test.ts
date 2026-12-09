// Feature coverage: annualMonthlyDrips
import assert from 'node:assert/strict'
import test from 'node:test'
import { PayvoraError } from '../dist/errors.js'
import { addCalendarMonths } from '../dist/server/modules/period.js'
import { createTestPayvora } from '../dist/testing/index.js'
import type { PayvoraDomainEvent } from '../dist/types/index.js'

const urls = { successUrl: 'https://app.test/success', cancelUrl: 'https://app.test/cancel' }
const start = '2024-01-31T15:00:00.000Z'

async function annual(accountId: string, mode: 'upfront' | 'monthly_drip' = 'monthly_drip', rolloverPolicy?: { enabled: boolean; maxRolloverCredits?: number | null; expiresAfterPeriods?: number | null }) {
  const clock = { now: new Date(start) }
  const ctx = await createTestPayvora({ now: () => clock.now })
  const plan = await ctx.payvora.catalog.upsertPlan({
    slug: `drip-${accountId}`,
    name: 'Annual',
    creditsPerPeriod: 100,
    displayOrder: 2,
    fullMonthlyListAmountCents: 3900,
    discountedMonthlyAmountCents: 2900,
    annualDisplayMonthlyAmountCents: 1900,
    annualCreditReleaseMode: mode,
    rolloverPolicy,
  })
  await ctx.payvora.catalog.syncPlan(plan.id)
  const session = await ctx.payvora.checkout.createSubscription({ accountId, planId: plan.id, billingInterval: 'year', ...urls })
  await ctx.payvora.webhooks.handleEvent(ctx.stripe.completeCheckout(session.id))
  return { ...ctx, clock, plan, accountId }
}

test('calendar months clamp the end of the month', () => {
  assert.equal(addCalendarMonths('2024-01-31T15:00:00.000Z', 1), '2024-02-29T15:00:00.000Z')
  assert.equal(addCalendarMonths('2025-01-31T15:00:00.000Z', 1), '2025-02-28T15:00:00.000Z')
  assert.equal(addCalendarMonths('2024-01-31T15:00:00.000Z', 2), '2024-03-31T15:00:00.000Z')
})

test('an annual plan grants the full year up front by default', async () => {
  const { payvora, clock, accountId } = await annual('ws_upfront', 'upfront')
  assert.equal((await payvora.catalog.getPlan(`drip-${accountId}`))?.annualCreditReleaseMode, 'upfront')
  assert.equal((await payvora.credits.getBalance(accountId)).available, 1200)
  clock.now = new Date(addCalendarMonths(start, 1))
  assert.equal((await payvora.credits.processDueDrips()).issued, 0)
  assert.equal((await payvora.credits.getBalance(accountId)).available, 1200)
  await payvora.close()
})

test('a monthly drip releases one twelfth per calendar month and then stops', async () => {
  const { payvora, clock, accountId } = await annual('ws_drip')
  const seen: PayvoraDomainEvent[] = []
  payvora.events.on('*', (event) => {
    seen.push(event)
  })
  assert.equal((await payvora.credits.getBalance(accountId)).available, 100)
  for (let month = 1; month <= 11; month += 1) {
    const due = addCalendarMonths(start, month)
    clock.now = new Date(Date.parse(due) - 1000)
    assert.equal((await payvora.credits.processDueDrips()).issued, 0)
    clock.now = new Date(due)
    assert.equal((await payvora.credits.processDueDrips()).issued, 1)
    assert.equal((await payvora.credits.getBalance(accountId)).available, (month + 1) * 100)
  }
  clock.now = new Date(addCalendarMonths(start, 12))
  assert.equal((await payvora.credits.processDueDrips()).issued, 0)
  assert.equal((await payvora.credits.getBalance(accountId)).available, 1200)
  const issued = seen.filter((event) => event.type === 'credit.drip_issued')
  assert.equal(issued.length, 11)
  const first = issued[0]
  assert.ok(first && first.type === 'credit.drip_issued')
  assert.equal(first.data.dripIndex, 2)
  assert.equal(first.data.amount, 100)
  assert.equal(first.data.nextDripAt, addCalendarMonths(start, 2))
  await payvora.close()
})

test('rollover policy applies between monthly drips', async () => {
  const dropped = await annual('ws_drip_drop', 'monthly_drip', { enabled: false })
  await dropped.payvora.credits.tryDebit({ accountId: dropped.accountId, amount: 40, reason: 'use', idempotencyKey: 'drip-spend' })
  dropped.clock.now = new Date(addCalendarMonths(start, 1))
  assert.equal((await dropped.payvora.credits.processDueDrips()).issued, 1)
  assert.equal((await dropped.payvora.credits.getBalance(dropped.accountId)).available, 100)
  await dropped.payvora.close()

  const capped = await annual('ws_drip_cap', 'monthly_drip', { enabled: true, maxRolloverCredits: 10, expiresAfterPeriods: 1 })
  capped.clock.now = new Date(addCalendarMonths(start, 1))
  assert.equal((await capped.payvora.credits.processDueDrips()).issued, 1)
  const balance = await capped.payvora.credits.getBalance(capped.accountId)
  assert.equal(balance.byBucket.rollover, 10)
  assert.equal(balance.byBucket.plan, 100)
  assert.equal(balance.available, 110)
  const rolloverLot = balance.lots.find((lot) => lot.bucket === 'rollover')
  assert.equal(rolloverLot?.expiresAt, addCalendarMonths(addCalendarMonths(start, 1), 1))
  await capped.payvora.close()
})

test('drips wait while the account is paused, past due, or blocked', async () => {
  const paused = await annual('ws_drip_pause')
  const view = await paused.payvora.accounts.get(paused.accountId)
  await paused.payvora.subscriptions.pause({ accountId: paused.accountId, cycles: 1 })
  paused.clock.now = new Date(view?.currentPeriodEnd ?? start)
  const dry = await paused.payvora.reconcile({ dryRun: true })
  assert.ok(dry.findings.some((finding) => finding.code === 'DUE_CREDIT_DRIP'))
  assert.equal(dry.issuedDrips, 0)
  const applied = await paused.payvora.reconcile({ dryRun: false })
  assert.equal(applied.issuedDrips, 0)
  assert.equal((await paused.payvora.credits.getBalance(paused.accountId)).available, 100)
  await paused.payvora.close()

  const late = await annual('ws_drip_late')
  const subscriptionId = (await late.payvora.accounts.get(late.accountId))?.stripeSubscriptionId ?? ''
  const subscription = late.stripe.subscriptions.get(subscriptionId)
  if (!subscription) throw new Error('missing subscription')
  subscription.status = 'past_due'
  await late.payvora.webhooks.handleEvent({
    id: 'evt_drip_past_due',
    type: 'customer.subscription.updated',
    data: { object: { id: subscriptionId, status: 'past_due', metadata: subscription.metadata, cancel_at_period_end: false, current_period_end: subscription.current_period_end } },
  })
  late.clock.now = new Date(addCalendarMonths(start, 1))
  assert.equal((await late.payvora.credits.processDueDrips()).issued, 0)
  subscription.status = 'active'
  await late.payvora.webhooks.handleEvent({
    id: 'evt_drip_recovered',
    type: 'customer.subscription.updated',
    data: { object: { id: subscriptionId, status: 'active', metadata: subscription.metadata, cancel_at_period_end: false, current_period_end: subscription.current_period_end } },
  })
  assert.equal((await late.payvora.credits.processDueDrips()).issued, 1)
  assert.equal((await late.payvora.credits.getBalance(late.accountId)).available, 200)
  await late.payvora.close()

  const blocked = await annual('ws_drip_blocked')
  await blocked.payvora.admin.blockAccount({ accountId: blocked.accountId, reason: 'review' })
  blocked.clock.now = new Date(addCalendarMonths(start, 1))
  assert.equal((await blocked.payvora.credits.processDueDrips()).issued, 0)
  await blocked.payvora.admin.unblockAccount({ accountId: blocked.accountId, reason: 'cleared' })
  assert.equal((await blocked.payvora.credits.processDueDrips()).issued, 1)
  await blocked.payvora.close()
})

test('a plan switch, renewal, or cancellation stops the previous drip schedule', async () => {
  const switched = await annual('ws_drip_switch')
  const basic = await switched.payvora.catalog.upsertPlan({
    slug: 'drip-basic',
    name: 'Basic',
    creditsPerPeriod: 40,
    displayOrder: 1,
    fullMonthlyListAmountCents: 900,
    discountedMonthlyAmountCents: 900,
    annualDisplayMonthlyAmountCents: 700,
  })
  await switched.payvora.catalog.syncPlan(basic.id)
  const scheduled = await switched.payvora.subscriptions.change({ accountId: switched.accountId, planId: basic.id, billingInterval: 'month', intent: 'downgrade' })
  assert.equal(scheduled.kind, 'scheduled')
  switched.clock.now = new Date(addCalendarMonths(start, 1))
  assert.equal((await switched.payvora.credits.processDueDrips()).issued, 1)
  assert.equal((await switched.payvora.credits.getBalance(switched.accountId)).available, 200)
  const periodEnd = (await switched.payvora.accounts.get(switched.accountId))?.currentPeriodEnd
  switched.clock.now = new Date(Date.parse(periodEnd ?? addCalendarMonths(start, 12)) + 1000)
  assert.deepEqual((await switched.payvora.subscriptions.applyDueDowngrades()).applied, [switched.accountId])
  assert.equal((await switched.payvora.credits.processDueDrips()).issued, 0)
  await switched.payvora.close()

  const renewed = await annual('ws_drip_renew')
  renewed.clock.now = new Date(addCalendarMonths(start, 1))
  assert.equal((await renewed.payvora.credits.processDueDrips()).issued, 1)
  const subscriptionId = (await renewed.payvora.accounts.get(renewed.accountId))?.stripeSubscriptionId ?? ''
  await renewed.payvora.webhooks.handleEvent(renewed.stripe.emitRenewal(subscriptionId))
  renewed.clock.now = new Date(addCalendarMonths(start, 2))
  assert.equal((await renewed.payvora.credits.processDueDrips()).issued, 1)
  await renewed.payvora.close()

  const canceled = await annual('ws_drip_cancel')
  await canceled.payvora.subscriptions.cancel({ accountId: canceled.accountId, mode: 'immediate' })
  canceled.clock.now = new Date(addCalendarMonths(start, 1))
  assert.equal((await canceled.payvora.credits.processDueDrips()).issued, 0)
  assert.equal((await canceled.payvora.credits.getBalance(canceled.accountId)).available, 0)
  await canceled.payvora.close()

  const monthly = await annual('ws_drip_month')
  const changed = await monthly.payvora.subscriptions.change({ accountId: monthly.accountId, planId: monthly.plan.id, billingInterval: 'month', intent: 'upgrade' })
  assert.equal(changed.kind, 'applied')
  monthly.clock.now = new Date(addCalendarMonths(start, 1))
  assert.equal((await monthly.payvora.credits.processDueDrips()).issued, 0)
  await monthly.payvora.close()
})

test('a versioned catalog entry keeps its own annual release mode in the hash', async () => {
  const clock = { now: new Date(start) }
  const { payvora, stripe } = await createTestPayvora({ now: () => clock.now })
  const plan = await payvora.catalog.upsertPlan({
    slug: 'catalog-drip',
    name: 'Catalog drip',
    creditsPerPeriod: 100,
    displayOrder: 1,
    fullMonthlyListAmountCents: 3900,
    discountedMonthlyAmountCents: 2900,
    annualDisplayMonthlyAmountCents: 1900,
  })
  await payvora.catalog.syncPlan(plan.id)
  const prices = [
    { currency: 'usd', interval: 'year' as const, promotionalAmountCents: 19000, listAmountCents: 22800 },
    { currency: 'usd', interval: 'month' as const, promotionalAmountCents: 2900, listAmountCents: 3900 },
  ]
  const upfrontDraft = await payvora.catalogs.createDraft({ name: 'Upfront' })
  await payvora.catalogs.upsertEntry(upfrontDraft.catalog!.id, { planId: plan.id, creditsPerPeriod: 80, annualCreditReleaseMode: 'upfront', prices })
  const upfront = await payvora.catalogs.publish(upfrontDraft.catalog!.id)
  const dripDraft = await payvora.catalogs.createDraft({ name: 'Drip' })
  await payvora.catalogs.upsertEntry(dripDraft.catalog!.id, { planId: plan.id, creditsPerPeriod: 80, annualCreditReleaseMode: 'monthly_drip', prices })
  const drip = await payvora.catalogs.publish(dripDraft.catalog!.id)
  assert.notEqual(drip?.configHash, upfront?.configHash)
  const againDraft = await payvora.catalogs.createDraft({ name: 'Drip again' })
  await payvora.catalogs.upsertEntry(againDraft.catalog!.id, { planId: plan.id, creditsPerPeriod: 80, annualCreditReleaseMode: 'monthly_drip', prices })
  const again = await payvora.catalogs.publish(againDraft.catalog!.id)
  assert.equal(again?.configHash, drip?.configHash)
  const session = await payvora.checkout.createSubscription({ accountId: 'ws_catalog_drip', planId: plan.id, billingInterval: 'year', ...urls })
  await payvora.webhooks.handleEvent(stripe.completeCheckout(session.id))
  assert.equal((await payvora.credits.getBalance('ws_catalog_drip')).available, 80)
  clock.now = new Date(addCalendarMonths(start, 1))
  assert.equal((await payvora.credits.processDueDrips()).issued, 1)
  assert.equal((await payvora.credits.getBalance('ws_catalog_drip')).available, 160)
  await payvora.close()
})

test('reconcile issues due drips, external plan changes cancel drips, and invalid modes are rejected', async () => {
  const { payvora, clock, accountId } = await annual('ws_drip_reconcile')
  await assert.rejects(
    () =>
      payvora.catalog.upsertPlan({
        slug: 'bad-drip',
        name: 'Bad',
        creditsPerPeriod: 100,
        displayOrder: 1,
        fullMonthlyListAmountCents: 1000,
        discountedMonthlyAmountCents: 1000,
        annualDisplayMonthlyAmountCents: 800,
        annualCreditReleaseMode: 'weekly' as 'upfront',
      }),
    (error: unknown) => error instanceof PayvoraError && error.code === 'INVALID_INPUT',
  )
  clock.now = new Date(addCalendarMonths(start, 1))
  const dry = await payvora.reconcile({ dryRun: true })
  assert.ok(dry.findings.some((finding) => finding.code === 'DUE_CREDIT_DRIP'))
  assert.equal(dry.issuedDrips, 0)
  const applied = await payvora.reconcile({ dryRun: false })
  assert.equal(applied.issuedDrips, 1)
  assert.equal((await payvora.credits.getBalance(accountId)).available, 200)

  const account = await payvora.accounts.get(accountId)
  const subscriptionId = account?.stripeSubscriptionId ?? ''
  await payvora.webhooks.handleEvent({
    id: 'evt_drip_external_cancel',
    type: 'customer.subscription.updated',
    data: { object: { id: subscriptionId, status: 'canceled', metadata: { accountId }, cancel_at_period_end: false } },
  })
  clock.now = new Date(addCalendarMonths(start, 2))
  assert.equal((await payvora.credits.processDueDrips()).issued, 0)
  await payvora.close()
})
