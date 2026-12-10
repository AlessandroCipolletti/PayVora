// Feature coverage: nativeTrials setupIntentTrials
import assert from 'node:assert/strict'
import test from 'node:test'
import { PayvoraError } from '../dist/errors.js'
import { createPayvoraHandler } from '../dist/http/index.js'
import { FakeStripe } from '../dist/stripe/fake.js'
import { RealStripe } from '../dist/stripe/real.js'
import { createTestPayvora } from '../dist/testing/index.js'

const urls = { successUrl: 'https://app.test/success', cancelUrl: 'https://app.test/cancel' }

async function planContext(accountId = 'ws_trial') {
  const seen = new Set<string>()
  const clock = { now: new Date('2026-06-01T00:00:00.000Z') }
  const ctx = await createTestPayvora({
    now: () => clock.now,
    beforeStartTrial: async ({ cardFunding, cardFingerprint }) => {
      if (cardFunding === 'prepaid') throw new PayvoraError('TRIAL_NOT_ALLOWED')
      if (cardFingerprint && seen.has(cardFingerprint)) throw new PayvoraError('TRIAL_NOT_ALLOWED')
      if (cardFingerprint) seen.add(cardFingerprint)
    },
  })
  const plan = await ctx.payvora.catalog.upsertPlan({ slug: 'trial-pro', name: 'Trial Pro', creditsPerPeriod: 100, displayOrder: 2, fullMonthlyListAmountCents: 4000, discountedMonthlyAmountCents: 3000, annualDisplayMonthlyAmountCents: 2000 })
  const smaller = await ctx.payvora.catalog.upsertPlan({ slug: 'trial-basic', name: 'Trial Basic', creditsPerPeriod: 30, displayOrder: 1, fullMonthlyListAmountCents: 1500, discountedMonthlyAmountCents: 1000, annualDisplayMonthlyAmountCents: 800 })
  await ctx.payvora.catalog.syncPlan(plan.id)
  await ctx.payvora.catalog.syncPlan(smaller.id)
  return { ...ctx, clock, plan, smaller, accountId, seen }
}

async function savedCard(ctx: Awaited<ReturnType<typeof planContext>>, accountId: string, card: { fingerprint: string; funding: string }) {
  const opened = await ctx.payvora.trials.createSetupIntent({ accountId, targetPlanId: ctx.plan.id, targetInterval: 'month' })
  ctx.stripe.confirmSetupIntent(opened.setupIntentId, card)
  return opened
}

test('a native trial stays trialing, can spend credits, and emits trial.ending_soon', async () => {
  const { payvora, stripe, plan, accountId } = await planContext()
  const events: string[] = []
  payvora.events.on('trial.started', (event) => {
    events.push(event.type)
  })
  payvora.events.on('trial.ending_soon', (event) => {
    events.push(event.type)
  })
  const session = await payvora.checkout.createSubscription({ accountId, planId: plan.id, billingInterval: 'month', trialPeriodDays: 14, ...urls })
  await payvora.webhooks.handleEvent(stripe.completeCheckout(session.id))
  const account = await payvora.accounts.get(accountId)
  assert.equal(account?.status, 'trialing')
  assert.equal(account?.credits.available, 100)
  const debit = await payvora.credits.tryDebit({ accountId, amount: 1, reason: 'use', idempotencyKey: 'native-debit' })
  assert.equal(debit.balanceAfter, 99)
  await payvora.webhooks.handleEvent(stripe.emitTrialWillEnd(account!.stripeSubscriptionId!))
  assert.deepEqual(events, ['trial.started', 'trial.ending_soon'])
  await assert.rejects(
    () => payvora.checkout.createSubscription({ accountId, planId: plan.id, billingInterval: 'month', ...urls }),
    (error: PayvoraError) => error.code === 'INVALID_SUBSCRIPTION_CHANGE',
  )
})

test('card trials refuse prepaid and reused fingerprints, then replace a card, switch plans, and cancel', async () => {
  const ctx = await planContext('ws_card')
  const prepaid = await savedCard(ctx, 'ws_card', { fingerprint: 'fp_prepaid', funding: 'prepaid' })
  await assert.rejects(
    () => ctx.payvora.trials.start({ accountId: 'ws_card', setupIntentId: prepaid.setupIntentId, trialCredits: 8, durationHours: 48, targetPlanId: ctx.plan.id, targetInterval: 'month' }),
    (error: PayvoraError) => error.code === 'TRIAL_NOT_ALLOWED',
  )
  const first = await savedCard(ctx, 'ws_card', { fingerprint: 'fp_one', funding: 'credit' })
  const started = await ctx.payvora.trials.start({ accountId: 'ws_card', setupIntentId: first.setupIntentId, trialCredits: 8, durationHours: 48, targetPlanId: ctx.plan.id, targetInterval: 'month', stepDownPlanId: ctx.smaller.id })
  assert.equal(started?.status, 'active')
  assert.equal((await ctx.payvora.accounts.get('ws_card'))?.credits.available, 8)
  const other = await planContext('ws_other')
  const reused = await savedCard(other, 'ws_other', { fingerprint: 'fp_one', funding: 'credit' })
  other.seen.add('fp_one')
  await assert.rejects(
    () => other.payvora.trials.start({ accountId: 'ws_other', setupIntentId: reused.setupIntentId, trialCredits: 8, durationHours: 48, targetPlanId: other.plan.id, targetInterval: 'month' }),
    (error: PayvoraError) => error.code === 'TRIAL_NOT_ALLOWED',
  )
  const replacement = await ctx.payvora.trials.createSetupIntent({ accountId: 'ws_replace_card', targetPlanId: ctx.plan.id, targetInterval: 'month' })
  await ctx.payvora.trials.start({ accountId: 'ws_replace_card', setupIntentId: (ctx.stripe.confirmSetupIntent(replacement.setupIntentId, { fingerprint: 'fp_old', funding: 'credit' }), replacement.setupIntentId), trialCredits: 4, durationHours: 24, targetPlanId: ctx.plan.id, targetInterval: 'month' })
  const replaceAccount = await ctx.payvora.accounts.get('ws_replace_card')
  const next = await ctx.stripe.createSetupIntent({ customerId: replaceAccount?.stripeCustomerId ?? 'cus_replace', metadata: { accountId: 'ws_replace_card' } })
  ctx.stripe.confirmSetupIntent(next.id, { fingerprint: 'fp_new', funding: 'debit' })
  const replaced = await ctx.payvora.trials.replacePaymentMethod({ accountId: 'ws_replace_card', setupIntentId: next.id })
  assert.equal(replaced?.cardFingerprint, 'fp_new')
  const switched = await ctx.payvora.trials.switchTargetPlan({ accountId: 'ws_card', targetPlanId: ctx.smaller.id, targetInterval: 'year' })
  assert.equal(switched?.targetPlanId, ctx.smaller.id)
  assert.equal(switched?.targetInterval, 'year')
  const canceled = await ctx.payvora.trials.cancel({ accountId: 'ws_card', reason: 'changed mind' })
  assert.equal(canceled?.status, 'canceled')
  assert.equal(canceled?.cancelReason, 'changed mind')
  assert.equal((await ctx.payvora.accounts.get('ws_card'))?.credits.available, 0)
  assert.equal((await ctx.payvora.accounts.get('ws_card'))?.status, 'none')
})

test('trial credit lots expire, and early conversion returns a 3DS secret until the invoice is paid', async () => {
  const ctx = await planContext('ws_expire')
  const opened = await savedCard(ctx, 'ws_expire', { fingerprint: 'fp_expire', funding: 'credit' })
  await ctx.payvora.trials.start({ accountId: 'ws_expire', setupIntentId: opened.setupIntentId, trialCredits: 6, durationHours: 5, targetPlanId: ctx.plan.id, targetInterval: 'month' })
  ctx.clock.now = new Date('2026-06-01T06:00:00.000Z')
  await ctx.payvora.credits.expireDueLots()
  assert.equal((await ctx.payvora.accounts.get('ws_expire'))?.credits.available, 0)

  const early = await planContext('ws_early')
  const card = await savedCard(early, 'ws_early', { fingerprint: 'fp_early', funding: 'credit' })
  await early.payvora.trials.start({ accountId: 'ws_early', setupIntentId: card.setupIntentId, trialCredits: 6, durationHours: 48, targetPlanId: early.plan.id, targetInterval: 'month' })
  early.stripe.offSessionScript.push('requires_action')
  const pending = await early.payvora.trials.convertNow({ accountId: 'ws_early' })
  assert.equal(pending.kind, 'requires_action')
  assert.ok(pending.clientSecret)
  assert.equal((await early.payvora.accounts.get('ws_early'))?.status, 'trialing')
  await early.payvora.webhooks.handleEvent(early.stripe.completeAuthentication(pending.subscriptionId))
  const converted = await early.payvora.accounts.get('ws_early')
  assert.equal(converted?.status, 'active')
  assert.equal(converted?.planId, early.plan.id)
  assert.equal(converted?.credits.available, 100)
})

test('processDue reminds, retries a soft decline, and converts on the step-down plan', async () => {
  const ctx = await planContext('ws_due')
  const opened = await savedCard(ctx, 'ws_due', { fingerprint: 'fp_due', funding: 'credit' })
  await ctx.payvora.trials.start({
    accountId: 'ws_due',
    setupIntentId: opened.setupIntentId,
    trialCredits: 5,
    durationHours: 1,
    targetPlanId: ctx.plan.id,
    targetInterval: 'month',
    stepDownPlanId: ctx.smaller.id,
  })
  const reminded = await ctx.payvora.trials.processDue({ reminderLeadHours: 2, retryDelaysHours: [24, 48] })
  assert.deepEqual(reminded.reminded, ['ws_due'])
  const again = await ctx.payvora.trials.processDue({ reminderLeadHours: 2, retryDelaysHours: [24, 48] })
  assert.deepEqual(again.reminded, [])
  ctx.stripe.offSessionScript.push({ declineCode: 'try_again_later' }, { declineCode: 'try_again_later' }, 'paid')
  ctx.clock.now = new Date('2026-06-01T01:00:01.000Z')
  const first = await ctx.payvora.trials.processDue({ retryDelaysHours: [24, 48] })
  assert.deepEqual(first.retrying, ['ws_due'])
  ctx.clock.now = new Date('2026-06-02T01:00:02.000Z')
  const second = await ctx.payvora.trials.processDue({ retryDelaysHours: [24, 48] })
  assert.deepEqual(second.retrying, ['ws_due'])
  ctx.clock.now = new Date('2026-06-04T01:00:03.000Z')
  const third = await ctx.payvora.trials.processDue({ retryDelaysHours: [24, 48] })
  assert.deepEqual(third.converted, ['ws_due'])
  const account = await ctx.payvora.accounts.get('ws_due')
  assert.equal(account?.planId, ctx.smaller.id)
  assert.equal(account?.credits.available, 30)
  const smallerPrice = (await ctx.payvora.catalog.listPlanPrices(ctx.smaller.id)).find((price: { interval: string; currency: string }) => price.interval === 'month' && price.currency === 'usd')
  assert.equal(ctx.stripe.lastOffSessionPriceId, smallerPrice?.stripePriceId)
})

test('a hard decline stops dunning, and the third failed setup cancels the intent', async () => {
  const ctx = await planContext('ws_hard')
  const opened = await savedCard(ctx, 'ws_hard', { fingerprint: 'fp_hard', funding: 'credit' })
  await ctx.payvora.trials.start({ accountId: 'ws_hard', setupIntentId: opened.setupIntentId, trialCredits: 3, durationHours: 1, targetPlanId: ctx.plan.id, targetInterval: 'month' })
  ctx.clock.now = new Date('2026-06-01T02:00:00.000Z')
  ctx.stripe.offSessionScript.push({ declineCode: 'stolen_card' })
  const failed = await ctx.payvora.trials.processDue()
  assert.deepEqual(failed.failed, ['ws_hard'])
  assert.equal((await ctx.payvora.trials.processDue()).failed.length, 0)

  const probes: string[] = []
  for (let index = 0; index < 3; index += 1) {
    const attempt = await ctx.payvora.trials.createSetupIntent({ accountId: 'ws_probe', targetPlanId: ctx.plan.id, targetInterval: 'month' })
    probes.push(attempt.setupIntentId)
    await ctx.payvora.webhooks.handleEvent(ctx.stripe.failSetupIntent(attempt.setupIntentId, { declineCode: 'card_declined', fingerprint: `fp_${index}` }))
  }
  assert.equal((await ctx.stripe.retrieveSetupIntent(probes[2]!)).status, 'canceled')
  await assert.rejects(
    () => ctx.payvora.trials.createSetupIntent({ accountId: 'ws_probe', targetPlanId: ctx.plan.id, targetInterval: 'month' }),
    (error: PayvoraError) => error.code === 'TRIAL_NOT_ALLOWED',
  )
})

test('trial HTTP routes and the real stripe trial requests', async () => {
  const ctx = await planContext('ws_http_trial')
  const handler = createPayvoraHandler({ payvora: ctx.payvora, authenticate: async () => ({ accountId: 'ws_http_trial', isOwner: true }) })
  const opened = await handler(new Request('http://payvora.test/v1/trials/setup-intent', {
    method: 'POST',
    body: JSON.stringify({ targetPlanId: ctx.plan.id, targetInterval: 'month' }),
  }))
  assert.equal(opened.status, 201)
  const body = await opened.json()
  assert.ok(body.clientSecret)
  ctx.stripe.confirmSetupIntent(body.setupIntentId, { fingerprint: 'fp_http', funding: 'credit' })
  const started = await handler(new Request('http://payvora.test/v1/trials/start', {
    method: 'POST',
    body: JSON.stringify({ setupIntentId: body.setupIntentId, trialCredits: 4, durationHours: 12, targetPlanId: ctx.plan.id, targetInterval: 'month' }),
  }))
  assert.equal(started.status, 201)

  const calls: string[] = []
  const stripe = new RealStripe({
    secretKey: 'sk_test_mock',
    fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${String(url)} ${typeof init?.body === 'string' ? init.body : ''}`)
      if (String(url).includes('/setup_intents')) return new Response(JSON.stringify({ id: 'seti_1', client_secret: 'seti_1_secret', status: 'requires_payment_method' }), { status: 200 })
      if (String(url).includes('/subscriptions')) return new Response(JSON.stringify({ id: 'sub_1', status: 'active', latest_invoice: { payment_intent: { status: 'succeeded' } } }), { status: 200 })
      return new Response(JSON.stringify({ id: 'cs_1', url: 'https://checkout.stripe.test/cs_1' }), { status: 200 })
    }) as typeof fetch,
  })
  await stripe.createSetupIntent({ customerId: 'cus_1', metadata: { accountId: 'ws' }, requestThreeDSecure: 'challenge', mandateOptions: { customer_acceptance: { type: 'online' } } })
  await stripe.createSubscriptionOffSession({ customerId: 'cus_1', priceId: 'price_1', paymentMethodId: 'pm_1', metadata: { payvora_trial_id: 'trl_1' }, offSession: true, idempotencyKey: 'trial-1' })
  await stripe.createCheckoutSession({ mode: 'subscription', customerId: 'cus_1', priceId: 'price_1', successUrl: urls.successUrl, cancelUrl: urls.cancelUrl, metadata: {}, trialPeriodDays: 14, idempotencyKey: 'trial-checkout' })
  const bodyText = decodeURIComponent(calls.join('\n'))
  assert.match(bodyText, /usage=off_session/)
  assert.match(bodyText, /request_three_d_secure\]=challenge/)
  assert.match(bodyText, /payment_behavior=error_if_incomplete/)
  assert.match(bodyText, /off_session=true/)
  assert.match(bodyText, /trial_period_days\]=14/)
  assert.equal(bodyText.includes('mandate_data'), false)
  assert.equal(bodyText.includes('confirm=true'), false)
  const unconfirmed = await new FakeStripe().createSetupIntent({ customerId: 'cus_fake', metadata: { accountId: 'ws' }, mandateOptions: { customer_acceptance: { type: 'online' } } })
  assert.equal(unconfirmed.status, 'requires_payment_method')
})

test('failed charge resets trialing account, replacePaymentMethod checks customer ownership, and auto-charge applies discount code', async () => {
  const ctx = await planContext('ws_edge')
  const promo = await ctx.payvora.discounts.upsert({ code: 'TRIAL20', kind: 'percent', percentOff: 20, duration: 'once' })
  const syncedPromo = await ctx.payvora.discounts.sync(promo.id)

  const opened = await ctx.payvora.trials.createSetupIntent({ accountId: 'ws_edge', targetPlanId: ctx.plan.id, targetInterval: 'month' })
  ctx.stripe.confirmSetupIntent(opened.setupIntentId, { fingerprint: 'fp_edge', funding: 'credit' })
  await ctx.payvora.trials.start({
    accountId: 'ws_edge',
    setupIntentId: opened.setupIntentId,
    trialCredits: 5,
    durationHours: 1,
    targetPlanId: ctx.plan.id,
    targetInterval: 'month',
    autoChargeDiscountCode: 'TRIAL20',
  })

  const foreignIntent = await ctx.stripe.createSetupIntent({ customerId: 'cus_foreign', metadata: {} })
  ctx.stripe.confirmSetupIntent(foreignIntent.id, { fingerprint: 'fp_foreign', funding: 'credit' })
  await assert.rejects(
    () => ctx.payvora.trials.replacePaymentMethod({ accountId: 'ws_edge', setupIntentId: foreignIntent.id }),
    (error: PayvoraError) => error.code === 'INVALID_INPUT',
  )

  ctx.clock.now = new Date(ctx.clock.now.getTime() + 2 * 60 * 60 * 1000)
  ctx.stripe.offSessionScript.push('paid')
  const done = await ctx.payvora.trials.processDue()
  assert.deepEqual(done.converted, ['ws_edge'])
  assert.equal(ctx.stripe.lastOffSessionPromotionCodeId, syncedPromo.stripePromotionCodeId)

  const hardCtx = await planContext('ws_hard_reset')
  const hardOpen = await hardCtx.payvora.trials.createSetupIntent({ accountId: 'ws_hard_reset', targetPlanId: hardCtx.plan.id, targetInterval: 'month' })
  hardCtx.stripe.confirmSetupIntent(hardOpen.setupIntentId, { fingerprint: 'fp_hard_reset', funding: 'credit' })
  await hardCtx.payvora.trials.start({ accountId: 'ws_hard_reset', setupIntentId: hardOpen.setupIntentId, trialCredits: 5, durationHours: 1, targetPlanId: hardCtx.plan.id, targetInterval: 'month' })
  hardCtx.clock.now = new Date(hardCtx.clock.now.getTime() + 2 * 60 * 60 * 1000)
  hardCtx.stripe.offSessionScript.push({ declineCode: 'stolen_card' })
  await hardCtx.payvora.trials.processDue()
  const afterFail = await hardCtx.payvora.accounts.get('ws_hard_reset')
  assert.equal(afterFail?.status, 'none')
})
