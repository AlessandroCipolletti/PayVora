// Feature coverage: directSubscriptionCancel subscriptionPause subscriptionProration inlineThreeDSecure billingPortalConfiguration saveOffer pastDueDunning
import assert from 'node:assert/strict'
import test from 'node:test'
import { createPayvoraHandler } from '../dist/http/index.js'
import { PayvoraError } from '../dist/errors.js'
import { RealStripe } from '../dist/stripe/real.js'
import { createPayvora } from '../dist/server/index.js'
import { FakeStripe, createTestPayvora } from '../dist/testing/index.js'

const urls = { successUrl: 'https://app.test/success', cancelUrl: 'https://app.test/cancel' }

async function subscribed(accountId: string, options?: { now?: () => Date }) {
  const ctx = await createTestPayvora({ now: options?.now })
  const starter = await ctx.payvora.catalog.upsertPlan({
    slug: 'starter',
    name: 'Starter',
    creditsPerPeriod: 1000,
    displayOrder: 1,
    fullMonthlyListAmountCents: 3900,
    discountedMonthlyAmountCents: 2900,
    annualDisplayMonthlyAmountCents: 1900,
    topUpPackCredits: 500,
    topUpPackAmountCents: 900,
  })
  const pro = await ctx.payvora.catalog.upsertPlan({
    slug: 'pro',
    name: 'Pro',
    creditsPerPeriod: 5000,
    displayOrder: 2,
    fullMonthlyListAmountCents: 7900,
    discountedMonthlyAmountCents: 5900,
    annualDisplayMonthlyAmountCents: 4900,
    topUpPackCredits: 500,
    topUpPackAmountCents: 900,
  })
  await ctx.payvora.catalog.syncAll()
  const session = await ctx.payvora.checkout.createSubscription({ accountId, planId: starter.id, billingInterval: 'month', ...urls })
  await ctx.payvora.webhooks.handleEvent(ctx.stripe.completeCheckout(session.id))
  return { ...ctx, starter, pro, accountId }
}

test('cancel, reactivate, and past-due immediate cancel', async () => {
  const { payvora, stripe, accountId } = await subscribed('ws_cancel')
  const seen: string[] = []
  payvora.events.on('*', (event) => {
    seen.push(event.type)
  })
  const scheduled = await payvora.subscriptions.cancel({ accountId, mode: 'at_period_end', reasonCode: 'too_expensive', customReason: 'Later' })
  assert.equal(scheduled?.cancelAtPeriodEnd, true)
  assert.equal(scheduled?.canceledReasonCode, 'too_expensive')
  assert.equal(scheduled?.autoPurchaseExtraCredits, false)
  assert.ok(seen.includes('subscription.cancel_scheduled'))
  const handler = createPayvoraHandler({ payvora, authenticate: async () => ({ accountId, isOwner: true }) })
  const reactivated = await handler(new Request('http://merchant.test/v1/subscriptions/reactivate', { method: 'POST' }))
  assert.equal(reactivated.status, 200)
  const back = await reactivated.json()
  assert.equal(back.cancelAtPeriodEnd, false)
  assert.equal(back.canceledReasonCode, null)
  assert.ok(seen.includes('subscription.reactivated'))
  const ended = await payvora.subscriptions.cancel({ accountId, mode: 'immediate', reasonCode: 'admin' })
  assert.equal(ended?.status, 'canceled')
  assert.equal(ended?.creditsBalance, 0)
  assert.equal(ended?.canceledReasonCode, 'admin')
  assert.equal(stripe.subscriptions.get(scheduled?.stripeSubscriptionId ?? '')?.status, 'canceled')

  const second = await subscribed('ws_past_cancel')
  const live = second.stripe.subscriptions.get((await second.payvora.accounts.get(second.accountId))?.stripeSubscriptionId ?? '')
  assert.ok(live)
  await second.payvora.webhooks.handleEvent(second.stripe.emitSubscriptionUpdated(live.id, { status: 'past_due' }))
  const forced = await second.payvora.subscriptions.cancel({ accountId: second.accountId, mode: 'at_period_end', reasonCode: 'past_due' })
  assert.equal(forced?.status, 'canceled')
  assert.equal(forced?.canceledReasonCode, 'past_due')
  await second.payvora.close()
  await payvora.close()
})

test('portal configuration, portal plan sync, and replaced subscriptions', async () => {
  const { payvora, stripe, starter, pro, accountId } = await subscribed('ws_portal')
  const portal = await payvora.portal.createSession({
    accountId,
    returnUrl: 'https://app.test/billing',
    features: { allowCancel: false, allowPlanSwitch: true, allowPaymentMethodUpdate: true, allowInvoiceHistory: true, allowCustomerUpdate: false },
  })
  assert.equal(stripe.portalConfigurations[0]?.features?.allowCancel, false)
  assert.equal(stripe.portalConfigurations[0]?.features?.allowPlanSwitch, true)
  assert.match(portal.url, /config=/)
  const first = await payvora.accounts.get(accountId)
  const previousId = first?.stripeSubscriptionId ?? ''
  const previous = stripe.subscriptions.get(previousId)
  assert.ok(previous)
  const replacement = await stripe.createCheckoutSession({
    mode: 'subscription',
    customerId: previous.customer,
    priceId: previous.items.data[0]?.price.id ?? '',
    successUrl: urls.successUrl,
    cancelUrl: urls.cancelUrl,
    metadata: { kind: 'subscription', accountId, planId: starter.id, billingInterval: 'month', userId: '', discountCodeId: '', promotionCode: '' },
    subscriptionMetadata: { accountId, planId: starter.id, billingInterval: 'month' },
    idempotencyKey: 'replacement-sub',
  })
  await payvora.webhooks.handleEvent(stripe.completeCheckout(replacement.id))
  const replaced = await payvora.accounts.get(accountId)
  assert.notEqual(replaced?.stripeSubscriptionId, previousId)
  assert.equal(stripe.subscriptions.get(previousId)?.status, 'canceled')
  await payvora.webhooks.handleEvent(stripe.emitSubscriptionUpdated(previousId, { status: 'past_due' }))
  assert.equal((await payvora.accounts.get(accountId))?.status, 'active')
  await payvora.webhooks.handleEvent(stripe.emitSubscriptionDeleted(previousId))
  assert.equal((await payvora.accounts.get(accountId))?.stripeSubscriptionId, replaced?.stripeSubscriptionId)
  assert.equal((await payvora.accounts.get(accountId))?.status, 'active')
  const proPrice = (await payvora.store.listPrices(pro.id)).find((price) => price.interval === 'month' && price.currency === 'usd')
  const current = stripe.subscriptions.get(replaced?.stripeSubscriptionId ?? '')
  assert.ok(current && proPrice?.stripePriceId)
  current.items.data[0]!.price.id = proPrice.stripePriceId
  await payvora.webhooks.handleEvent(stripe.emitSubscriptionUpdated(current.id, {}))
  assert.equal((await payvora.accounts.get(accountId))?.planId, pro.id)
  assert.equal((await payvora.accounts.get(accountId))?.billingInterval, 'month')
  await payvora.close()
})

test('pause before the skip clears without a charge, and a later pause waits for cooldown', async () => {
  const now = new Date()
  const { payvora, stripe, accountId } = await subscribed('ws_pause_early', { now: () => now })
  await payvora.credits.tryDebit({ accountId, amount: 1, reason: 'before', idempotencyKey: 'pause-before' })
  const paused = await payvora.subscriptions.pause({ accountId, cycles: 1 })
  assert.ok(paused?.pauseStartsAt)
  assert.equal(stripe.subscriptions.get(paused?.stripeSubscriptionId ?? '')?.pause_collection?.behavior, 'void')
  const cleared = await payvora.subscriptions.resume({ accountId })
  assert.equal(cleared.kind, 'cleared')
  assert.equal(cleared.account?.pauseStartsAt, null)
  assert.ok(cleared.account?.lastPauseUsedAt)
  await assert.rejects(() => payvora.subscriptions.pause({ accountId, cycles: 1 }), (error: PayvoraError) => error.code === 'PAUSE_NOT_ALLOWED')
  await payvora.close()
})

test('a skipped cycle blocks debits until the resume invoice is paid', async () => {
  const now = new Date()
  const { payvora, stripe, accountId } = await subscribed('ws_pause_late', { now: () => now })
  const paused = await payvora.subscriptions.pause({ accountId, cycles: 1 })
  const subscriptionId = paused?.stripeSubscriptionId ?? ''
  const customerId = stripe.subscriptions.get(subscriptionId)?.customer ?? ''
  now.setTime(Date.parse(paused?.pauseStartsAt ?? '') + 1000)
  await assert.rejects(() => payvora.credits.tryDebit({ accountId, amount: 1, reason: 'paused', idempotencyKey: 'pause-block' }), (error: PayvoraError) => error.code === 'SUBSCRIPTION_PAUSED')
  stripe.openInvoices.push({ id: 'in_skip', subscriptionId, customerId, status: 'open' })
  stripe.upgradeOutcome = 'requires_action'
  const challenge = await payvora.subscriptions.resume({ accountId })
  assert.equal(challenge.kind, 'requires_action')
  assert.ok((await payvora.accounts.get(accountId))?.pauseStartsAt)
  stripe.upgradeOutcome = 'paid'
  const seen: string[] = []
  payvora.events.on('subscription.resumed', () => {
    seen.push('resumed')
  })
  const billed = await payvora.subscriptions.resume({ accountId })
  assert.equal(billed.kind, 'billed')
  assert.ok(stripe.voidedInvoiceIds.includes('in_skip'))
  assert.equal(billed.account?.pauseStartsAt, null)
  assert.equal(billed.account?.status, 'active')
  assert.deepEqual(seen, ['resumed'])
  await payvora.credits.tryDebit({ accountId, amount: 1, reason: 'after', idempotencyKey: 'pause-after' })
  await payvora.close()
})

test('interval switches, currency, proration, 3DS, and early renewal', async () => {
  const { payvora, stripe, starter, pro, accountId } = await subscribed('ws_change')
  await payvora.catalog.upsertPlanPrice({ planId: starter.id, currency: 'eur', interval: 'month', promotionalAmountCents: 2500, listAmountCents: 3500 })
  await payvora.catalog.upsertPlanPrice({ planId: pro.id, currency: 'eur', interval: 'month', promotionalAmountCents: 4900, listAmountCents: 6900 })
  await payvora.catalog.syncPlan(starter.id)
  await payvora.catalog.syncPlan(pro.id)
  const full = await payvora.subscriptions.previewChange({ accountId, planId: pro.id, interval: 'month', prorationMode: 'none' })
  const prorated = await payvora.subscriptions.previewChange({ accountId, planId: pro.id, interval: 'month', prorationMode: 'stripe_proration' })
  const couponPreview = await payvora.subscriptions.previewChange({ accountId, planId: pro.id, interval: 'month', prorationMode: 'unspent_credit_coupon' })
  assert.equal(full.amountDue, 5900)
  assert.equal(prorated.amountDue, 3000)
  assert.equal(couponPreview.amountDue, 5900)
  const beforeCoupons = stripe.coupons.size
  const upgraded = await payvora.subscriptions.change({ accountId, planId: pro.id, billingInterval: 'month', intent: 'upgrade', prorationMode: 'unspent_credit_coupon' })
  assert.equal(upgraded.kind, 'applied')
  assert.equal(stripe.coupons.size, beforeCoupons + 1)
  const yearly = await payvora.subscriptions.change({ accountId, planId: pro.id, billingInterval: 'year', intent: 'upgrade' })
  assert.equal(yearly.kind, 'applied')
  assert.equal(yearly.account?.billingInterval, 'year')
  const balance = yearly.account?.creditsBalance ?? 0
  const renewed = await payvora.subscriptions.renewEarly({ accountId })
  assert.equal(renewed.kind, 'renewed')
  assert.ok((renewed.account?.creditsBalance ?? 0) > balance)
  const back = await payvora.subscriptions.change({ accountId, planId: pro.id, billingInterval: 'month', intent: 'upgrade', prorationMode: 'stripe_proration' })
  assert.equal(back.kind, 'applied')
  const scheduled = await payvora.subscriptions.change({ accountId, planId: starter.id, billingInterval: 'month', intent: 'downgrade', currency: 'eur' })
  assert.equal(scheduled.kind, 'scheduled')
  const schedule = [...stripe.schedules.values()].at(-1)
  const starterEur = (await payvora.store.listPrices(starter.id)).find((price) => price.currency === 'eur' && price.interval === 'month')
  assert.equal(schedule?.nextPriceId, starterEur?.stripePriceId)
  await payvora.webhooks.handleEvent({ id: 'evt_schedule_released', type: 'subscription_schedule.released', data: { object: { id: schedule?.id } } })
  assert.equal((await payvora.accounts.get(accountId))?.pendingDowngradePlanId, null)

  const fx = await subscribed('ws_fx')
  await fx.payvora.catalog.upsertPlanPrice({ planId: fx.starter.id, currency: 'eur', interval: 'month', promotionalAmountCents: 2500, listAmountCents: 3500 })
  await fx.payvora.catalog.upsertPlanPrice({ planId: fx.pro.id, currency: 'eur', interval: 'month', promotionalAmountCents: 4900, listAmountCents: 6900 })
  await fx.payvora.catalog.syncPlan(fx.starter.id)
  await fx.payvora.catalog.syncPlan(fx.pro.id)
  const moved = await fx.payvora.subscriptions.change({ accountId: fx.accountId, planId: fx.pro.id, billingInterval: 'month', intent: 'upgrade', currency: 'eur' })
  assert.equal(moved.kind, 'applied')
  const movedSub = fx.stripe.subscriptions.get(moved.account?.stripeSubscriptionId ?? '')
  assert.equal(movedSub?.items.data[0]?.price.currency, 'eur')
  const down = await fx.payvora.subscriptions.change({ accountId: fx.accountId, planId: fx.starter.id, billingInterval: 'month', intent: 'downgrade' })
  assert.equal(down.kind, 'scheduled')
  const fxSchedule = [...fx.stripe.schedules.values()].at(-1)
  const fxStarter = (await fx.payvora.store.listPrices(fx.starter.id)).find((price) => price.currency === 'eur' && price.interval === 'month')
  assert.equal(fxSchedule?.nextPriceId, fxStarter?.stripePriceId)
  await fx.payvora.close()

  const secure = await subscribed('ws_3ds')
  secure.stripe.upgradeOutcome = 'requires_action'
  const action = await secure.payvora.subscriptions.change({ accountId: secure.accountId, planId: secure.pro.id, billingInterval: 'month', intent: 'upgrade' })
  assert.equal(action.kind, 'requires_action')
  assert.equal((await secure.payvora.accounts.get(secure.accountId))?.planId, secure.starter.id)
  assert.equal((await secure.payvora.accounts.get(secure.accountId))?.status, 'active')
  const attempts = await secure.payvora.store.listUpgradeAttempts(secure.accountId)
  assert.equal(attempts[0]?.failure_code, 'authentication_required')
  assert.equal(attempts[0]?.resolved_at, null)
  secure.stripe.upgradeOutcome = 'paid'
  const paid = await secure.payvora.subscriptions.change({ accountId: secure.accountId, planId: secure.pro.id, billingInterval: 'month', intent: 'upgrade' })
  assert.equal(paid.kind, 'applied')
  assert.equal((await secure.payvora.accounts.get(secure.accountId))?.planId, secure.pro.id)
  const resolved = await secure.payvora.store.listUpgradeAttempts(secure.accountId)
  assert.ok(resolved.every((attempt) => attempt.resolved_at))
  await secure.payvora.close()
  await payvora.close()
})

test('a prorated upgrade invoice matches the preview', async () => {
  const { payvora, pro, accountId } = await subscribed('ws_prorate_invoice')
  const preview = await payvora.subscriptions.previewChange({ accountId, planId: pro.id, interval: 'month', prorationMode: 'stripe_proration' })
  const changed = await payvora.subscriptions.change({ accountId, planId: pro.id, billingInterval: 'month', intent: 'upgrade', prorationMode: 'stripe_proration' })
  assert.equal(changed.kind, 'applied')
  const payment = (await payvora.store.listPayments({ accountId, type: 'upgrade', limit: 5 })).items[0]
  assert.equal(payment?.totalMinor, preview.total)
  assert.equal(payment?.taxMinor, preview.tax)
  assert.equal(payment?.subtotalMinor, preview.subtotal)
  await payvora.close()
})

test('a due downgrade releases the schedule before changing the price', async () => {
  const { payvora, stripe, accountId } = await subscribed('ws_due_order')
  const lower = await payvora.catalog.upsertPlan({
    slug: 'lower-due',
    name: 'Lower due',
    creditsPerPeriod: 100,
    displayOrder: 0,
    fullMonthlyListAmountCents: 900,
    discountedMonthlyAmountCents: 900,
    annualDisplayMonthlyAmountCents: 700,
  })
  await payvora.catalog.syncPlan(lower.id)
  const scheduled = await payvora.subscriptions.change({ accountId, planId: lower.id, billingInterval: 'month', intent: 'downgrade' })
  assert.equal(scheduled.kind, 'scheduled')
  await payvora.store.updateAccount(accountId, { currentPeriodEnd: '2020-01-01T00:00:00.000Z' })
  const order: string[] = []
  const release = stripe.releaseSubscriptionSchedule.bind(stripe)
  const update = stripe.updateSubscription.bind(stripe)
  stripe.releaseSubscriptionSchedule = async (scheduleId) => {
    order.push('release')
    await release(scheduleId)
  }
  stripe.updateSubscription = async (input) => {
    order.push('update')
    const managed = [...stripe.schedules.values()].some((schedule) => schedule.subscriptionId === input.subscriptionId && schedule.status === 'active')
    assert.equal(managed, false)
    return update(input)
  }
  const applied = await payvora.subscriptions.applyDueDowngrades()
  assert.deepEqual(applied.applied, [accountId])
  assert.deepEqual(order, ['release', 'update'])
  assert.equal((await payvora.accounts.get(accountId))?.planId, lower.id)
  await payvora.close()
})

test('past-due refetch, setup intent recovery, uncollectible invoices, and save offers', async () => {
  const { payvora, stripe, starter, accountId } = await subscribed('ws_dunning')
  const account = await payvora.accounts.get(accountId)
  const subscription = stripe.subscriptions.get(account?.stripeSubscriptionId ?? '')
  assert.ok(subscription)
  await payvora.webhooks.handleEvent({
    id: 'evt_stale_past_due',
    type: 'customer.subscription.updated',
    data: { object: { ...subscription, status: 'past_due' } },
  })
  assert.equal((await payvora.accounts.get(accountId))?.status, 'active')
  const dunningEvents: string[] = []
  payvora.events.on('subscription.past_due', () => {
    dunningEvents.push('past_due')
  })
  payvora.events.on('subscription.recovered', () => {
    dunningEvents.push('recovered')
  })
  await payvora.webhooks.handleEvent(stripe.emitSubscriptionUpdated(subscription.id, { status: 'past_due' }))
  await assert.rejects(() => payvora.credits.tryDebit({ accountId, amount: 1, reason: 'past', idempotencyKey: 'past-block' }), (error: PayvoraError) => error.code === 'SUBSCRIPTION_PAST_DUE')
  stripe.openInvoices.push({ id: 'in_recover', subscriptionId: subscription.id, customerId: subscription.customer, status: 'open' })
  await payvora.webhooks.handleEvent({ id: 'evt_setup', type: 'setup_intent.succeeded', data: { object: { id: 'seti_1', customer: subscription.customer } } })
  assert.equal((await payvora.accounts.get(accountId))?.status, 'active')
  assert.deepEqual(dunningEvents, ['past_due', 'recovered'])
  await payvora.credits.tryDebit({ accountId, amount: 1, reason: 'recovered', idempotencyKey: 'past-ok' })
  const offered = await payvora.subscriptions.grantSaveOffer({ accountId, credits: 25, cooldownDays: 30, idempotencyKey: 'save-1' })
  assert.equal(offered.replayed, false)
  assert.ok(offered.lastSaveOfferAt)
  await assert.rejects(
    () => payvora.subscriptions.grantSaveOffer({ accountId, credits: 25, cooldownDays: 30, idempotencyKey: 'save-2' }),
    (error: PayvoraError) => error.code === 'SAVE_OFFER_COOLDOWN',
  )
  const pro = await payvora.catalog.upsertPlan({
    slug: 'lower',
    name: 'Lower',
    creditsPerPeriod: 100,
    displayOrder: 0,
    fullMonthlyListAmountCents: 900,
    discountedMonthlyAmountCents: 900,
    annualDisplayMonthlyAmountCents: 700,
  })
  await payvora.catalog.syncPlan(pro.id)
  const scheduled = await payvora.subscriptions.change({ accountId, planId: pro.id, billingInterval: 'month', intent: 'downgrade' })
  assert.equal(scheduled.kind, 'scheduled')
  const scheduleId = (await payvora.accounts.get(accountId))?.stripeScheduleId
  await payvora.webhooks.handleEvent({ id: 'evt_schedule_canceled', type: 'subscription_schedule.canceled', data: { object: { id: scheduleId } } })
  assert.equal((await payvora.accounts.get(accountId))?.stripeScheduleId, null)

  const ended = await subscribed('ws_uncollectible')
  const uncollectibleEvents: string[] = []
  ended.payvora.events.on('invoice.uncollectible', (event) => {
    if (event.type === 'invoice.uncollectible') uncollectibleEvents.push(event.data.invoiceId ?? '')
  })
  const endedAccount = await ended.payvora.accounts.get(ended.accountId)
  await ended.payvora.webhooks.handleEvent({
    id: 'evt_uncollectible',
    type: 'invoice.marked_uncollectible',
    data: { object: { id: 'in_bad', subscription: endedAccount?.stripeSubscriptionId } },
  })
  assert.deepEqual(uncollectibleEvents, ['in_bad'])
  assert.equal((await ended.payvora.accounts.get(ended.accountId))?.status, 'canceled')
  assert.equal((await ended.payvora.accounts.get(ended.accountId))?.creditsBalance, 0)
  await ended.payvora.webhooks.handleEvent(ended.stripe.emitSubscriptionDeleted(endedAccount?.stripeSubscriptionId ?? ''))
  assert.equal((await ended.payvora.accounts.get(ended.accountId))?.status, 'canceled')
  await ended.payvora.close()

  const stripeOpen = new FakeStripe()
  const open = createPayvora(
    {
      storage: { databaseUrl: 'sqlite::memory:' },
      features: 'all',
      featureEnv: null,
      autoMigrate: true,
      blockDebitWhenPastDue: false,
      stripe: { mode: 'fake', secretKey: 'sk_test_fake', webhookSecret: 'whsec_test', businessProfileId: 'profile_test', channels: ['checkout'] },
    },
    { stripe: stripeOpen },
  )
  await open.migrate()
  const plan = await open.catalog.upsertPlan({
    slug: 'open',
    name: 'Open',
    creditsPerPeriod: 10,
    displayOrder: 1,
    fullMonthlyListAmountCents: 100,
    discountedMonthlyAmountCents: 100,
    annualDisplayMonthlyAmountCents: 80,
  })
  await open.catalog.syncPlan(plan.id)
  const session = await open.checkout.createSubscription({ accountId: 'ws_open', planId: plan.id, billingInterval: 'month', ...urls })
  await open.webhooks.handleEvent(stripeOpen.completeCheckout(session.id))
  const openSub = (await open.accounts.get('ws_open'))?.stripeSubscriptionId ?? ''
  await open.webhooks.handleEvent(stripeOpen.emitSubscriptionUpdated(openSub, { status: 'past_due' }))
  await open.credits.tryDebit({ accountId: 'ws_open', amount: 1, reason: 'allowed', idempotencyKey: 'open-debit' })
  await open.close()
  await payvora.close()
  assert.equal(starter.slug, 'starter')
})

test('real stripe builds a portal configuration and retries an upgrade that needs authentication', async () => {
  const calls: Array<{ url: string; method: string; body: string }> = []
  const real = new RealStripe({
    secretKey: 'sk_test_example',
    fetchImpl: async (input, init) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      const body = String(init?.body ?? '')
      calls.push({ url, method, body })
      if (url.endsWith('/billing_portal/configurations') && method === 'POST') return json({ id: 'bpc_1' })
      if (url.endsWith('/billing_portal/sessions') && method === 'POST') return json({ id: 'bps_1', url: 'https://billing.stripe.test/session' })
      if (url.includes('/subscriptions/sub_3ds') && method === 'GET') {
        return json({ id: 'sub_3ds', customer: 'cus_1', status: 'active', items: { data: [{ id: 'si_1', price: { id: 'price_old', unit_amount: 100 } }] }, metadata: {} })
      }
      if (url.includes('/subscriptions/sub_3ds') && method === 'POST' && body.includes('error_if_incomplete')) return jsonError(402, 'authentication_required')
      if (url.includes('/subscriptions/sub_3ds') && method === 'POST' && body.includes('pending_if_incomplete')) {
        return json({
          id: 'sub_3ds',
          customer: 'cus_1',
          status: 'active',
          items: { data: [{ id: 'si_1', price: { id: 'price_old' } }] },
          latest_invoice: { id: 'in_3ds', payment_intent: { id: 'pi_3ds', client_secret: 'pi_3ds_secret' } },
          metadata: {},
        })
      }
      if (url.includes('/subscriptions/sub_preview') && method === 'GET') {
        return json({ id: 'sub_preview', customer: 'cus_1', status: 'active', items: { data: [{ id: 'si_2', price: { id: 'price_old' } }] }, metadata: {} })
      }
      if (url.endsWith('/invoices/create_preview') && method === 'POST') return json({ amount_due: 400, currency: 'usd', subtotal: 400 })
      return jsonError(404, 'missing')
    },
  })
  const portal = await real.createPortalSession({
    customerId: 'cus_1',
    returnUrl: 'https://app.test/billing',
    features: { allowCancel: false, allowPlanSwitch: true },
  })
  assert.equal(portal.configurationId, 'bpc_1')
  assert.match(calls.find((call) => call.url.endsWith('/billing_portal/configurations'))?.body ?? '', /subscription_cancel/)
  const action = await real.updateSubscription({ subscriptionId: 'sub_3ds', priceId: 'price_new', paymentBehavior: 'error_if_incomplete', prorationBehavior: 'none' })
  assert.equal(action.requiresAction?.clientSecret, 'pi_3ds_secret')
  assert.equal(action.requiresAction?.invoiceId, 'in_3ds')
  assert.equal(action.invoiceEvent, undefined)
  const preview = await real.previewUpcomingInvoice({ subscriptionId: 'sub_preview', priceId: 'price_new', prorationBehavior: 'always_invoice' })
  assert.equal(preview.amountDue, 400)
})

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
}

function jsonError(status: number, code: string): Response {
  return new Response(JSON.stringify({ error: { message: code, code } }), { status, headers: { 'content-type': 'application/json' } })
}
