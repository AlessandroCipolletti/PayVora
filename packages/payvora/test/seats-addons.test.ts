// Feature coverage: seatSubscriptions recurringAddons
import assert from 'node:assert/strict'
import test from 'node:test'
import { PayvoraError } from '../dist/errors.js'
import { createPayvoraHandler } from '../dist/http/index.js'
import { addCalendarMonths } from '../dist/server/modules/period.js'
import { RealStripe } from '../dist/stripe/real.js'
import { createTestPayvora } from '../dist/testing/index.js'
import type { PayvoraDomainEvent } from '../dist/types/index.js'

const urls = { successUrl: 'https://app.test/success', cancelUrl: 'https://app.test/cancel' }

async function subscribe(accountId: string, input: { credits?: number; interval?: 'month' | 'year'; mode?: 'upfront' | 'monthly_drip'; scale?: boolean; quantity?: number; addons?: Array<{ addonId: string; quantity?: number }> } = {}) {
  const clock = { now: new Date('2026-03-01T00:00:00.000Z') }
  const ctx = await createTestPayvora({ now: () => clock.now })
  const plan = await ctx.payvora.catalog.upsertPlan({
    slug: `seats-${accountId}`,
    name: 'Seats',
    creditsPerPeriod: input.credits ?? 100,
    displayOrder: 1,
    fullMonthlyListAmountCents: 2000,
    discountedMonthlyAmountCents: 2000,
    annualDisplayMonthlyAmountCents: 1500,
    annualCreditReleaseMode: input.mode,
    creditsScaleWithSeats: input.scale === true,
  })
  await ctx.payvora.catalog.syncPlan(plan.id)
  const session = await ctx.payvora.checkout.createSubscription({
    accountId,
    planId: plan.id,
    billingInterval: input.interval ?? 'month',
    quantity: input.quantity,
    addons: input.addons,
    ...urls,
  })
  await ctx.payvora.webhooks.handleEvent(ctx.stripe.completeCheckout(session.id))
  return { ...ctx, clock, plan, accountId }
}

test('seat checkout scales credits only when the plan asks for it', async () => {
  const scaled = await subscribe('ws_seats', { scale: true, quantity: 3 })
  assert.equal((await scaled.payvora.accounts.get(scaled.accountId))?.seatQuantity, 3)
  assert.equal((await scaled.payvora.credits.getBalance(scaled.accountId)).available, 300)
  await scaled.payvora.close()

  const plain = await subscribe('ws_plain', { quantity: 3 })
  assert.equal((await plain.payvora.accounts.get(plain.accountId))?.seatQuantity, 3)
  assert.equal((await plain.payvora.credits.getBalance(plain.accountId)).available, 100)
  await plain.payvora.close()
})

test('raising seats grants the delta and lowering seats keeps the balance', async () => {
  const ctx = await subscribe('ws_delta', { scale: true, quantity: 2 })
  const seen: PayvoraDomainEvent[] = []
  ctx.payvora.events.on('*', (event) => {
    seen.push(event)
  })
  await ctx.payvora.subscriptions.updateSeats({ accountId: ctx.accountId, quantity: 2 })
  assert.equal((await ctx.payvora.credits.getBalance(ctx.accountId)).available, 200)
  await ctx.payvora.subscriptions.updateSeats({ accountId: ctx.accountId, quantity: 4 })
  assert.equal((await ctx.payvora.credits.getBalance(ctx.accountId)).available, 400)
  await ctx.payvora.subscriptions.updateSeats({ accountId: ctx.accountId, quantity: 3 })
  assert.equal((await ctx.payvora.credits.getBalance(ctx.accountId)).available, 400)
  assert.equal((await ctx.payvora.accounts.get(ctx.accountId))?.seatQuantity, 3)
  const updates = seen.filter((event) => event.type === 'subscription.seats_updated')
  assert.equal(updates.length, 3)
  const raised = updates[1]
  assert.ok(raised && raised.type === 'subscription.seats_updated')
  assert.equal(raised.data.quantity, 4)
  assert.equal(raised.data.previousQuantity, 2)
  await ctx.payvora.close()
})

test('add-ons attach, resize, detach, and count on the next renewal', async () => {
  const ctx = await subscribe('ws_addon', { scale: true, quantity: 2 })
  const addon = await ctx.payvora.catalog.upsertAddon({ slug: 'priority', name: 'Priority', creditsPerPeriod: 40, amountCents: 500, interval: 'month' })
  const seen: PayvoraDomainEvent[] = []
  ctx.payvora.events.on('*', (event) => {
    seen.push(event)
  })
  const attached = await ctx.payvora.subscriptions.attachAddon({ accountId: ctx.accountId, addonId: addon.id, quantity: 2 })
  assert.equal(attached.quantity, 2)
  assert.equal((await ctx.payvora.credits.getBalance(ctx.accountId)).available, 200)
  await ctx.payvora.subscriptions.updateAddonQuantity({ accountId: ctx.accountId, addonId: addon.id, quantity: 3 })
  const account = await ctx.payvora.accounts.get(ctx.accountId)
  await ctx.payvora.webhooks.handleEvent(ctx.stripe.emitRenewal(account?.stripeSubscriptionId ?? ''))
  assert.equal((await ctx.payvora.credits.getBalance(ctx.accountId)).available, 200 + 200 + 120)
  await ctx.payvora.subscriptions.detachAddon({ accountId: ctx.accountId, addonId: addon.id })
  await ctx.payvora.webhooks.handleEvent(ctx.stripe.emitRenewal(account?.stripeSubscriptionId ?? ''))
  assert.equal((await ctx.payvora.credits.getBalance(ctx.accountId)).available, 520 + 200)
  const rows = await ctx.payvora.store.listAccountAddons(ctx.accountId)
  assert.equal(rows[0]?.status, 'removed')
  assert.ok(seen.some((event) => event.type === 'subscription.addon_attached' && event.data.quantity === 2))
  assert.ok(seen.some((event) => event.type === 'subscription.addon_detached'))
  await ctx.payvora.close()
})

test('checkout add-ons and a portal quantity change stay in sync', async () => {
  const ctx = await createTestPayvora()
  const plan = await ctx.payvora.catalog.upsertPlan({
    slug: 'portal-seats',
    name: 'Portal',
    creditsPerPeriod: 50,
    displayOrder: 1,
    fullMonthlyListAmountCents: 1000,
    discountedMonthlyAmountCents: 1000,
    annualDisplayMonthlyAmountCents: 800,
    creditsScaleWithSeats: true,
  })
  await ctx.payvora.catalog.syncPlan(plan.id)
  const addon = await ctx.payvora.catalog.upsertAddon({ slug: 'storage', name: 'Storage', creditsPerPeriod: 15, amountCents: 300, interval: 'month' })
  const session = await ctx.payvora.checkout.createSubscription({ accountId: 'ws_portal', planId: plan.id, billingInterval: 'month', quantity: 2, addons: [{ addonId: addon.slug, quantity: 2 }], ...urls })
  await ctx.payvora.webhooks.handleEvent(ctx.stripe.completeCheckout(session.id))
  assert.equal((await ctx.payvora.credits.getBalance('ws_portal')).available, 100 + 30)
  const account = await ctx.payvora.accounts.get('ws_portal')
  const subscription = ctx.stripe.subscriptions.get(account?.stripeSubscriptionId ?? '')
  assert.ok(subscription)
  const base = subscription.items.data[0]
  assert.ok(base)
  base.quantity = 5
  await ctx.payvora.webhooks.handleEvent(ctx.stripe.emitSubscriptionUpdated(subscription.id, {}))
  assert.equal((await ctx.payvora.accounts.get('ws_portal'))?.seatQuantity, 5)
  assert.equal((await ctx.payvora.credits.getBalance('ws_portal')).available, 130)
  const active = await ctx.payvora.store.listAccountAddons('ws_portal', 'active')
  assert.equal(active.length, 1)
  assert.equal(active[0]?.quantity, 2)
  await ctx.payvora.close()
})

test('an annual monthly drip scales with seats and grants add-on credits once', async () => {
  const clock = { now: new Date('2026-01-31T15:00:00.000Z') }
  const ctx = await createTestPayvora({ now: () => clock.now })
  const plan = await ctx.payvora.catalog.upsertPlan({
    slug: 'drip-seats',
    name: 'Drip seats',
    creditsPerPeriod: 100,
    displayOrder: 1,
    fullMonthlyListAmountCents: 2000,
    discountedMonthlyAmountCents: 2000,
    annualDisplayMonthlyAmountCents: 1500,
    annualCreditReleaseMode: 'monthly_drip',
    creditsScaleWithSeats: true,
  })
  await ctx.payvora.catalog.syncPlan(plan.id)
  const addon = await ctx.payvora.catalog.upsertAddon({ slug: 'drip-extra', name: 'Extra', creditsPerPeriod: 25, amountCents: 400, interval: 'year' })
  const session = await ctx.payvora.checkout.createSubscription({ accountId: 'ws_drip_seats', planId: plan.id, billingInterval: 'year', quantity: 2, addons: [{ addonId: addon.id, quantity: 2 }], ...urls })
  await ctx.payvora.webhooks.handleEvent(ctx.stripe.completeCheckout(session.id))
  assert.equal((await ctx.payvora.credits.getBalance('ws_drip_seats')).available, 200 + 50)
  const drip = await ctx.payvora.store.getActiveCreditDrip('ws_drip_seats')
  assert.equal(drip?.creditsPerDrip, 200)
  clock.now = new Date(addCalendarMonths('2026-01-31T15:00:00.000Z', 1))
  assert.equal((await ctx.payvora.credits.processDueDrips()).issued, 1)
  assert.equal((await ctx.payvora.credits.getBalance('ws_drip_seats')).available, 450)
  await ctx.payvora.subscriptions.updateSeats({ accountId: 'ws_drip_seats', quantity: 3 })
  assert.equal((await ctx.payvora.store.getActiveCreditDrip('ws_drip_seats'))?.creditsPerDrip, 300)
  assert.equal((await ctx.payvora.credits.getBalance('ws_drip_seats')).available, 450 + 100)
  await ctx.payvora.close()
})

test('owner and admin HTTP routes manage seats and add-ons', async () => {
  const ctx = await subscribe('ws_http_seats', { scale: true })
  const handler = createPayvoraHandler({
    payvora: ctx.payvora,
    authenticate: async (request) => request.headers.get('x-admin') ? { isAdmin: true, accountId: 'admin' } : { accountId: 'ws_http_seats', isOwner: true },
  })
  const created = await handler(new Request('https://app.test/v1/admin/addons', { method: 'POST', headers: { 'x-admin': '1', 'content-type': 'application/json' }, body: JSON.stringify({ slug: 'http-addon', name: 'HTTP add-on', creditsPerPeriod: 10, amountCents: 200, interval: 'month' }) }))
  assert.equal(created.status, 201)
  const listed = await handler(new Request('https://app.test/v1/admin/addons', { headers: { 'x-admin': '1' } }))
  const addons = await listed.json() as Array<{ id: string }>
  assert.equal(addons.length, 1)
  const seats = await handler(new Request('https://app.test/v1/subscriptions/seats', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ quantity: 2 }) }))
  assert.equal(seats.status, 200)
  const body = await seats.json() as { seatQuantity: number; credits: { available: number } }
  assert.equal(body.seatQuantity, 2)
  assert.equal(body.credits.available, 200)
  const addonId = addons[0]?.id ?? ''
  const attached = await handler(new Request('https://app.test/v1/subscriptions/addons', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ addonId, quantity: 1 }) }))
  assert.equal(attached.status, 201)
  const resized = await handler(new Request(`https://app.test/v1/subscriptions/addons/${addonId}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ quantity: 4 }) }))
  assert.equal(resized.status, 200)
  const detached = await handler(new Request(`https://app.test/v1/subscriptions/addons/${addonId}`, { method: 'DELETE' }))
  assert.equal(detached.status, 200)
  const missing = await handler(new Request('https://app.test/v1/subscriptions/addons', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ addonId: 'missing' }) }))
  assert.equal(missing.status, 404)
  const error = await missing.json() as { code: string }
  assert.equal(error.code, 'ADDON_NOT_FOUND')
  await ctx.payvora.close()
})

test('RealStripe sends subscription item quantity changes', async () => {
  const calls: Array<{ url: string; method: string; body: string }> = []
  const real = new RealStripe({
    secretKey: 'sk_test_example',
    fetchImpl: async (input, init) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      const body = String(init?.body ?? '')
      calls.push({ url, method, body })
      if (url.includes('/subscription_items')) return new Response(JSON.stringify({ id: 'si_addon' }), { status: 200 })
      return new Response(JSON.stringify({
        id: 'sub_1',
        customer: 'cus_1',
        status: 'active',
        items: { data: [{ id: 'si_base', quantity: 1, price: { id: 'price_base', unit_amount: 1000, currency: 'usd' } }] },
      }), { status: 200 })
    },
  })
  await real.updateSubscription({ subscriptionId: 'sub_1', quantity: 4, creditGrant: 'none' })
  await real.addSubscriptionItem({ subscriptionId: 'sub_1', priceId: 'price_addon', quantity: 2 })
  await real.updateSubscriptionItem({ itemId: 'si_addon', quantity: 3 })
  await real.deleteSubscriptionItem({ itemId: 'si_addon' })
  const update = calls.find((call) => call.method === 'POST' && call.url.includes('/v1/subscriptions/sub_1'))
  assert.ok(update?.body.includes('quantity'))
  assert.ok(update?.body.includes('4'))
  assert.ok(calls.some((call) => call.url.includes('/v1/subscription_items') && call.method === 'POST'))
  assert.ok(calls.some((call) => call.url.includes('/v1/subscription_items/si_addon') && call.method === 'DELETE'))
})

test('a missing add-on is rejected before checkout', async () => {
  const ctx = await createTestPayvora()
  const plan = await ctx.payvora.catalog.upsertPlan({ slug: 'need-addon', name: 'Need', creditsPerPeriod: 10, displayOrder: 1, fullMonthlyListAmountCents: 100, discountedMonthlyAmountCents: 100, annualDisplayMonthlyAmountCents: 80 })
  await ctx.payvora.catalog.syncPlan(plan.id)
  await assert.rejects(() => ctx.payvora.checkout.createSubscription({ accountId: 'ws_missing', planId: plan.id, billingInterval: 'month', addons: [{ addonId: 'nope' }], ...urls }), (error: PayvoraError) => error.code === 'ADDON_NOT_FOUND')
  await ctx.payvora.close()
})

test('lowering seats resizes future drips and mismatched add-on intervals are rejected', async () => {
  const ctx = await subscribe('ws_drip_down', { interval: 'year', mode: 'monthly_drip', scale: true, quantity: 4 })
  assert.equal((await ctx.payvora.credits.getBalance(ctx.accountId)).available, 400)
  await ctx.payvora.subscriptions.updateSeats({ accountId: ctx.accountId, quantity: 2 })
  assert.equal((await ctx.payvora.credits.getBalance(ctx.accountId)).available, 400)
  assert.equal((await ctx.payvora.store.getActiveCreditDrip(ctx.accountId))?.creditsPerDrip, 200)

  const account = await ctx.payvora.accounts.get(ctx.accountId)
  const sub = ctx.stripe.subscriptions.get(account?.stripeSubscriptionId ?? '')
  assert.ok(sub && sub.items.data[0])
  sub.items.data[0].quantity = 3
  await ctx.payvora.webhooks.handleEvent(ctx.stripe.emitSubscriptionUpdated(sub.id, {}))
  assert.equal((await ctx.payvora.store.getActiveCreditDrip(ctx.accountId))?.creditsPerDrip, 300)

  const monthlyAddon = await ctx.payvora.catalog.upsertAddon({ slug: 'monthly-only', name: 'Monthly', creditsPerPeriod: 10, amountCents: 100, interval: 'month' })
  await assert.rejects(() => ctx.payvora.subscriptions.attachAddon({ accountId: ctx.accountId, addonId: monthlyAddon.id }), (error: PayvoraError) => error.code === 'INVALID_INPUT')
  await assert.rejects(() => ctx.payvora.checkout.createSubscription({ accountId: 'ws_mismatch', planId: ctx.plan.id, billingInterval: 'year', addons: [{ addonId: monthlyAddon.id }], ...urls }), (error: PayvoraError) => error.code === 'INVALID_INPUT')
  await ctx.payvora.close()
})
