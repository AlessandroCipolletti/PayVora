// Feature coverage: nativeTrials setupIntentTrials
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { PayvoraError } from '../dist/errors.js'
import { FEATURES } from '../dist/features/registry.js'
import { createPayvoraHandler } from '../dist/http/index.js'
import { HTTP_ROUTES } from '../dist/server/index.js'
import { FakeStripe } from '../dist/stripe/fake.js'
import { RealStripe } from '../dist/stripe/real.js'
import type { Payvora } from '../dist/server/index.js'
import { createTestPayvora } from '../dist/testing/index.js'
import { repoRoot } from './repo-root.js'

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
  const awaiting = await early.payvora.accounts.get('ws_early')
  assert.equal(awaiting?.status, 'trialing')
  assert.equal(awaiting?.stripeSubscriptionId, null)
  assert.equal(awaiting?.activeTrial?.status, 'converting')
  assert.equal((await early.payvora.trials.getForAccount('ws_early'))?.status, 'converting')
  await early.payvora.webhooks.handleEvent(early.stripe.completeAuthentication(pending.subscriptionId))
  const converted = await early.payvora.accounts.get('ws_early')
  assert.equal(converted?.status, 'active')
  assert.equal(converted?.planId, early.plan.id)
  assert.equal(converted?.credits.available, 100)
  assert.equal(converted?.activeTrial, null)
  assert.equal(await early.payvora.trials.getForAccount('ws_early'), null)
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
  const restricted = new RealStripe({
    secretKey: 'sk_test_mock',
    fetchImpl: (async (_url: string | URL | Request, init?: RequestInit) => {
      calls.push(`RESTRICTED ${typeof init?.body === 'string' ? init.body : ''}`)
      return new Response(JSON.stringify({ id: 'seti_card', client_secret: 'seti_card_secret', status: 'requires_payment_method' }), { status: 200 })
    }) as typeof fetch,
  })
  await restricted.createSetupIntent({ customerId: 'cus_1', metadata: { accountId: 'ws' }, allowedPaymentMethodTypes: ['card', 'sepa_debit'] })
  await stripe.createSubscriptionOffSession({ customerId: 'cus_1', priceId: 'price_1', paymentMethodId: 'pm_1', metadata: { payvora_trial_id: 'trl_1' }, offSession: true, idempotencyKey: 'trial-1' })
  await stripe.createCheckoutSession({ mode: 'subscription', customerId: 'cus_1', priceId: 'price_1', successUrl: urls.successUrl, cancelUrl: urls.cancelUrl, metadata: {}, trialPeriodDays: 14, idempotencyKey: 'trial-checkout' })
  const bodyText = decodeURIComponent(calls.join('\n'))
  const restrictedBody = decodeURIComponent(calls.filter((call) => call.startsWith('RESTRICTED')).join('\n'))
  const dashboardBody = decodeURIComponent(calls.filter((call) => !call.startsWith('RESTRICTED')).join('\n'))
  assert.match(bodyText, /usage=off_session/)
  assert.match(dashboardBody, /automatic_payment_methods\[enabled\]=true/)
  assert.match(dashboardBody, /automatic_payment_methods\[allow_redirects\]=never/)
  assert.equal(dashboardBody.includes('allowed_payment_method_types'), false)
  assert.match(restrictedBody, /allowed_payment_method_types\[0\]=card/)
  assert.match(restrictedBody, /allowed_payment_method_types\[1\]=sepa_debit/)
  assert.equal(restrictedBody.includes('automatic_payment_methods'), false)
  assert.equal(/(?:^|[&\n])payment_method_types(?:\[|=)/.test(bodyText), false)
  assert.match(bodyText, /request_three_d_secure\]=challenge/)
  assert.match(bodyText, /payment_behavior=error_if_incomplete/)
  assert.match(bodyText, /off_session=true/)
  assert.match(bodyText, /trial_period_days\]=14/)
  assert.equal(bodyText.includes('mandate_data'), false)
  assert.equal(bodyText.includes('confirm=true'), false)
  const unconfirmedStripe = new FakeStripe()
  const unconfirmed = await unconfirmedStripe.createSetupIntent({ customerId: 'cus_fake', metadata: { accountId: 'ws' }, mandateOptions: { customer_acceptance: { type: 'online' } } })
  assert.equal(unconfirmed.status, 'requires_payment_method')
  assert.equal(unconfirmedStripe.lastSetupIntentAllowedPaymentMethodTypes, undefined)
})

test('the host chooses which SetupIntent payment methods Payvora sends to Stripe', async () => {
  const ctx = await planContext('ws_methods')
  await ctx.payvora.trials.createSetupIntent({ accountId: 'ws_methods', targetPlanId: ctx.plan.id, targetInterval: 'month' })
  assert.equal(ctx.stripe.lastSetupIntentAllowedPaymentMethodTypes, undefined)
  await ctx.payvora.trials.createSetupIntent({
    accountId: 'ws_methods',
    targetPlanId: ctx.plan.id,
    targetInterval: 'month',
    allowedPaymentMethodTypes: ['card', 'card'],
  })
  assert.deepEqual(ctx.stripe.lastSetupIntentAllowedPaymentMethodTypes, ['card'])
  await assert.rejects(
    () => ctx.payvora.trials.createSetupIntent({ accountId: 'ws_methods', targetPlanId: ctx.plan.id, targetInterval: 'month', allowedPaymentMethodTypes: [] }),
    (error: unknown) => error instanceof PayvoraError && error.code === 'INVALID_INPUT',
  )
  await assert.rejects(
    () => new FakeStripe().createSetupIntent({ customerId: 'cus_bad', metadata: {}, allowedPaymentMethodTypes: ['Card'] }),
    (error: unknown) => error instanceof PayvoraError && error.code === 'INVALID_INPUT',
  )
})

test('failed charge resets trialing account, replacePaymentMethod checks customer ownership, and auto-charge applies discount code', async () => {
  const ctx = await planContext('ws_edge')
  const promo = await ctx.payvora.discounts.upsert({ code: 'TRIAL20', kind: 'percent', percentOff: 20, duration: 'once' })
  if (!promo) throw new Error('missing discount')
  const syncedPromo = await ctx.payvora.discounts.sync(promo.id)
  if (!syncedPromo) throw new Error('missing discount')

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

const accountTrialKeys = ['accountId', 'autoChargeDiscountCode', 'cancelReason', 'chargeAttempts', 'createdAt', 'currency', 'endsAt', 'hasPaymentMethod', 'id', 'lastDeclineCode', 'nextChargeAt', 'reminderSentAt', 'startsAt', 'status', 'stepDownPlanId', 'targetInterval', 'targetPlanId', 'targetPlanName', 'trialCredits', 'updatedAt']
const activeTrialKeys = ['autoChargeDiscountCode', 'chargeAttempts', 'currency', 'endsAt', 'hasPaymentMethod', 'id', 'lastDeclineCode', 'nextChargeAt', 'reminderSentAt', 'startsAt', 'status', 'stepDownPlanId', 'targetInterval', 'targetPlanId', 'targetPlanName', 'trialCredits']

function assertNoCardSecrets(value: unknown) {
  const text = JSON.stringify(value)
  assert.equal(text.includes('paymentMethodId'), false)
  assert.equal(text.includes('cardFingerprint'), false)
  assert.equal(text.includes('cardFunding'), false)
  assert.equal(text.includes('setupIntentId'), false)
  assert.equal(text.includes('sk_'), false)
}

test('trial reads follow pending, active, switched, canceled, converted, and failed trials', async () => {
  const ctx = await planContext('ws_read')
  const handler = createPayvoraHandler({ payvora: ctx.payvora, authenticate: async () => ({ accountId: 'ws_read', isOwner: true }) })
  const current = async () => handler(new Request('http://payvora.test/v1/trials/current'))

  const before = await current()
  assert.equal(before.status, 200)
  assert.equal((await before.json()).trial, null)
  assert.equal(await ctx.payvora.trials.getForAccount('ws_read'), null)
  assert.deepEqual(await ctx.payvora.trials.listForAccount('ws_read'), [])

  const opened = await ctx.payvora.trials.createSetupIntent({ accountId: 'ws_read', targetPlanId: ctx.plan.id, targetInterval: 'month' })
  const pending = await ctx.payvora.trials.getForAccount('ws_read')
  assert.equal(pending?.status, 'pending_card')
  assert.equal(pending?.targetPlanId, ctx.plan.id)
  assert.equal(pending?.targetPlanName, 'Trial Pro')
  assert.equal(pending?.hasPaymentMethod, false)
  assert.deepEqual(Object.keys(pending ?? {}).sort(), accountTrialKeys)
  assertNoCardSecrets(pending)
  const pendingBilling = await ctx.payvora.accounts.get('ws_read')
  assert.equal(pendingBilling?.activeTrial?.id, pending?.id)
  assert.equal(pendingBilling?.activeTrial?.status, 'pending_card')
  assert.equal(pendingBilling?.activeTrial?.targetPlanName, 'Trial Pro')
  assert.equal(pendingBilling?.activeTrial?.hasPaymentMethod, false)
  assert.deepEqual(Object.keys(pendingBilling?.activeTrial ?? {}).sort(), activeTrialKeys)
  assert.equal(pendingBilling?.stripeSubscriptionId, null)
  assertNoCardSecrets(pendingBilling?.activeTrial)
  const pendingHttp = await (await current()).json()
  assert.equal(pendingHttp.trial.id, pending?.id)
  assert.equal(pendingHttp.trial.status, 'pending_card')
  assertNoCardSecrets(pendingHttp.trial)

  ctx.stripe.confirmSetupIntent(opened.setupIntentId, { fingerprint: 'fp_read', funding: 'credit' })
  await ctx.payvora.trials.start({ accountId: 'ws_read', setupIntentId: opened.setupIntentId, trialCredits: 8, durationHours: 48, targetPlanId: ctx.plan.id, targetInterval: 'month' })
  const active = await ctx.payvora.trials.getForAccount('ws_read')
  assert.equal(active?.id, pending?.id)
  assert.equal(active?.status, 'active')
  assert.equal(active?.hasPaymentMethod, true)
  assert.equal(active?.trialCredits, 8)
  const activeBilling = await ctx.payvora.accounts.get('ws_read')
  assert.equal(activeBilling?.status, 'trialing')
  assert.equal(activeBilling?.stripeSubscriptionId, null)
  assert.equal(activeBilling?.activeTrial?.targetPlanName, 'Trial Pro')
  assert.equal(activeBilling?.activeTrial?.hasPaymentMethod, true)
  assertNoCardSecrets(active)
  assertNoCardSecrets(activeBilling?.activeTrial)

  await ctx.payvora.trials.switchTargetPlan({ accountId: 'ws_read', targetPlanId: ctx.smaller.id, targetInterval: 'year' })
  const switched = await ctx.payvora.trials.getForAccount('ws_read')
  assert.equal(switched?.id, pending?.id)
  assert.equal(switched?.status, 'active')
  assert.equal(switched?.targetPlanId, ctx.smaller.id)
  assert.equal(switched?.targetPlanName, 'Trial Basic')
  assert.equal(switched?.targetInterval, 'year')
  assert.equal((await ctx.payvora.accounts.get('ws_read'))?.activeTrial?.targetPlanName, 'Trial Basic')

  ctx.clock.now = new Date(ctx.clock.now.getTime() + 1000)
  const canceled = await ctx.payvora.trials.cancel({ accountId: 'ws_read', reason: 'changed mind' })
  assert.equal(canceled?.status, 'canceled')
  assert.equal(await ctx.payvora.trials.getForAccount('ws_read'), null)
  assert.equal((await ctx.payvora.accounts.get('ws_read'))?.activeTrial, null)
  const cleared = await (await current()).json()
  assert.equal(cleared.trial, null)

  ctx.clock.now = new Date(ctx.clock.now.getTime() + 1000)
  const again = await ctx.payvora.trials.createSetupIntent({ accountId: 'ws_read', targetPlanId: ctx.plan.id, targetInterval: 'month' })
  ctx.stripe.confirmSetupIntent(again.setupIntentId, { fingerprint: 'fp_read_next', funding: 'credit' })
  await ctx.payvora.trials.start({ accountId: 'ws_read', setupIntentId: again.setupIntentId, trialCredits: 4, durationHours: 24, targetPlanId: ctx.plan.id, targetInterval: 'month' })
  ctx.stripe.offSessionScript.push('paid')
  const converted = await ctx.payvora.trials.convertNow({ accountId: 'ws_read' })
  assert.equal(converted.kind, 'converted')
  assert.equal(await ctx.payvora.trials.getForAccount('ws_read'), null)
  assert.equal((await ctx.payvora.accounts.get('ws_read'))?.activeTrial, null)
  const history = await ctx.payvora.trials.listForAccount('ws_read')
  const stored = await ctx.payvora.store.listTrialsForAccount('ws_read')
  assert.deepEqual(history.map((trial) => trial.id), stored.map((trial) => trial.id))
  assert.deepEqual(history.map((trial) => trial.status), ['converted', 'canceled'])
  assert.equal(history[0]?.targetPlanName, 'Trial Pro')
  assert.equal(history[1]?.cancelReason, 'changed mind')
  assert.equal(history[1]?.targetPlanName, 'Trial Basic')
  assert.ok(history[0] && history[1] && history[0].createdAt >= history[1].createdAt)
  for (const trial of history) assertNoCardSecrets(trial)

  const failedCtx = await planContext('ws_read_fail')
  const failedOpen = await failedCtx.payvora.trials.createSetupIntent({ accountId: 'ws_read_fail', targetPlanId: failedCtx.plan.id, targetInterval: 'month' })
  failedCtx.stripe.confirmSetupIntent(failedOpen.setupIntentId, { fingerprint: 'fp_read_fail', funding: 'credit' })
  await failedCtx.payvora.trials.start({ accountId: 'ws_read_fail', setupIntentId: failedOpen.setupIntentId, trialCredits: 3, durationHours: 1, targetPlanId: failedCtx.plan.id, targetInterval: 'month' })
  assert.equal((await failedCtx.payvora.trials.getForAccount('ws_read_fail'))?.status, 'active')
  failedCtx.clock.now = new Date(failedCtx.clock.now.getTime() + 2 * 60 * 60 * 1000)
  failedCtx.stripe.offSessionScript.push({ declineCode: 'stolen_card' })
  await failedCtx.payvora.trials.processDue()
  assert.equal(await failedCtx.payvora.trials.getForAccount('ws_read_fail'), null)
  assert.equal((await failedCtx.payvora.accounts.get('ws_read_fail'))?.activeTrial, null)
  const failedHistory = await failedCtx.payvora.trials.listForAccount('ws_read_fail')
  assert.equal(failedHistory[0]?.status, 'failed')
  assert.equal(failedHistory[0]?.lastDeclineCode, 'stolen_card')
  assertNoCardSecrets(failedHistory[0])
})

test('account trial history breaks ties by id when created_at matches', async () => {
  const ctx = await planContext('ws_order')
  const first = await ctx.payvora.store.insertTrial({ accountId: 'ws_order', status: 'canceled', targetPlanId: ctx.plan.id })
  const second = await ctx.payvora.store.insertTrial({ accountId: 'ws_order', status: 'failed', targetPlanId: ctx.smaller.id })
  assert.equal(first.createdAt, second.createdAt)
  const expected = [first, second].sort((left, right) => {
    const byCreatedAt = right.createdAt.localeCompare(left.createdAt)
    if (byCreatedAt !== 0) return byCreatedAt
    if (left.id === right.id) return 0
    return left.id < right.id ? 1 : -1
  })
  const stored = await ctx.payvora.store.listTrialsForAccount('ws_order')
  const listed = await ctx.payvora.trials.listForAccount('ws_order')
  assert.deepEqual(stored.map((trial) => trial.id), expected.map((trial) => trial.id))
  assert.deepEqual(listed.map((trial) => trial.id), expected.map((trial) => trial.id))
  assert.equal(listed.find((trial) => trial.id === first.id)?.targetPlanName, 'Trial Pro')
  assert.equal(listed.find((trial) => trial.id === second.id)?.targetPlanName, 'Trial Basic')
})

test('trial reads stay closed when the trials feature is disabled', async () => {
  const { payvora } = await createTestPayvora({ features: 'saas', channels: ['checkout'] })
  const closed = payvora as Payvora
  await payvora.accounts.ensure('acct_plain')
  const account = await payvora.accounts.get('acct_plain')
  assert.equal(account?.activeTrial, null)
  await assert.rejects(
    async () => closed.trials.getForAccount('acct_plain'),
    (error: PayvoraError) => error.code === 'FEATURE_NOT_ENABLED',
  )
  await assert.rejects(
    async () => closed.trials.listForAccount('acct_plain'),
    (error: PayvoraError) => error.code === 'FEATURE_NOT_ENABLED',
  )
  const handler = createPayvoraHandler({ payvora, authenticate: async () => ({ accountId: 'acct_plain', isOwner: true }) })
  const response = await handler(new Request('http://payvora.test/v1/trials/current'))
  assert.equal(response.status, 404)
  await payvora.close()
})

test('trial read route is in the registry, OpenAPI, and capabilities', async () => {
  assert.equal(FEATURES.trials.routes.includes('GET /v1/trials/current'), true)
  assert.equal(HTTP_ROUTES.some((route) => route.method === 'GET' && route.path === '/v1/trials/current'), true)
  const { payvora } = await createTestPayvora()
  const openapi = payvora.discovery.openapi() as {
    paths: Record<string, unknown>
    components?: { schemas?: Record<string, unknown> }
  }
  assert.ok(openapi.paths['/v1/trials/current'])
  assert.ok(openapi.components?.schemas?.ActiveTrial)
  assert.ok(openapi.components?.schemas?.AccountTrial)
  assert.match(JSON.stringify(openapi.paths['/v1/accounts/{accountId}']), /activeTrial/)
  await payvora.close()

  const root = repoRoot(fileURLToPath(new URL('.', import.meta.url)))
  const packageSpec = readFileSync(join(root, 'packages/payvora/schemas/openapi.json'), 'utf8')
  const rootSpec = readFileSync(join(root, 'schemas/openapi.json'), 'utf8')
  assert.equal(packageSpec, rootSpec)
  const spec = JSON.parse(packageSpec) as { paths: Record<string, unknown>; components?: { schemas?: Record<string, unknown> } }
  assert.deepEqual(spec.paths['/v1/trials/current'], openapi.paths['/v1/trials/current'])
  assert.deepEqual(spec.components?.schemas?.ActiveTrial, openapi.components?.schemas?.ActiveTrial)
  assert.deepEqual(spec.components?.schemas?.AccountTrial, openapi.components?.schemas?.AccountTrial)
  assert.deepEqual(spec.paths['/v1/accounts/{accountId}'], openapi.paths['/v1/accounts/{accountId}'])
  const docsCaps = readFileSync(join(root, 'docs/agents/capabilities.json'), 'utf8')
  const packageCaps = readFileSync(join(root, 'packages/payvora/capabilities.json'), 'utf8')
  assert.equal(docsCaps, packageCaps)
  const caps = JSON.parse(docsCaps) as { selection: { features: { trials: { routes: number } }; presets: { all: { routes: number } } } }
  assert.equal(caps.selection.features.trials.routes, FEATURES.trials.routes.length)
  assert.equal(caps.selection.presets.all.routes, 119)
})

test('a zero-credit card trial cancels and converts without the credits feature', async () => {
  const clock = { now: new Date('2026-06-01T00:00:00.000Z') }
  const { payvora, stripe } = await createTestPayvora({ features: 'saas,trials', channels: ['checkout'], now: () => clock.now })
  const plan = await payvora.catalog.upsertPlan({
    slug: 'plain-pro',
    name: 'Plain Pro',
    creditsPerPeriod: 0,
    displayOrder: 1,
    fullMonthlyListAmountCents: 2000,
    discountedMonthlyAmountCents: 2000,
    annualDisplayMonthlyAmountCents: 1600,
  })
  await payvora.catalog.syncPlan(plan.id)
  const opened = await payvora.trials.createSetupIntent({ accountId: 'acct_plain_trial', targetPlanId: plan.id, targetInterval: 'month' })
  stripe.confirmSetupIntent(opened.setupIntentId, { fingerprint: 'fp_plain', funding: 'credit' })
  await payvora.trials.start({
    accountId: 'acct_plain_trial',
    setupIntentId: opened.setupIntentId,
    trialCredits: 0,
    durationHours: 48,
    targetPlanId: plan.id,
    targetInterval: 'month',
  })
  const canceled = await payvora.trials.cancel({ accountId: 'acct_plain_trial' })
  assert.equal(canceled?.status, 'canceled')
  assert.equal((await payvora.accounts.get('acct_plain_trial'))?.status, 'none')

  const again = await payvora.trials.createSetupIntent({ accountId: 'acct_plain_convert', targetPlanId: plan.id, targetInterval: 'month' })
  stripe.confirmSetupIntent(again.setupIntentId, { fingerprint: 'fp_convert', funding: 'credit' })
  const started = await payvora.trials.start({
    accountId: 'acct_plain_convert',
    setupIntentId: again.setupIntentId,
    trialCredits: 0,
    durationHours: 48,
    targetPlanId: plan.id,
    targetInterval: 'month',
  })
  if (!started?.endsAt) throw new Error('The trial is missing endsAt.')
  clock.now = new Date(Date.parse(started.endsAt) + 1000)
  const due = await payvora.trials.processDue()
  assert.deepEqual(due.converted, ['acct_plain_convert'])
  const account = await payvora.accounts.get('acct_plain_convert')
  assert.equal(account?.status, 'active')
  assert.equal(typeof account?.stripeSubscriptionId, 'string')
  await payvora.close()
})
