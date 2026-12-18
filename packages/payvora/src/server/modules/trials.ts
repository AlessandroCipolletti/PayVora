import { isPayvoraError, PayvoraError } from '../../errors.js'
import { hasFeature, requireFeature } from '../../features/runtime.js'
import type { TrialRow } from '../../storage/store.js'
import { normalizeAllowedPaymentMethodTypes } from '../../stripe/setup-intent-methods.js'
import type { StripeSubscription } from '../../stripe/types.js'
import type { AccountTrialView } from '../../types/index.js'
import { accountTrialView } from '../trial-views.js'
import { releaseSubscriptionCredits } from './credits.js'
import type { ModuleHost } from './host.js'
import { machineChargeTax, storedTax, taxEventData } from './tax-record.js'
import { taxedSubscriptionOffSession } from './tax-charge.js'

const RETRYABLE_DECLINES = new Set(['try_again_later', 'processing_error', 'issuer_not_available', 'approve_with_id', 'reenter_transaction', 'insufficient_funds'])

async function readOpenTrial(host: ModuleHost, accountId: string): Promise<AccountTrialView | null> {
  const store = await host.use()
  const trial = await store.findOpenTrial(accountId)
  if (!trial) return null
  return presentTrial(store, trial)
}

async function listAccountTrials(host: ModuleHost, accountId: string): Promise<AccountTrialView[]> {
  const store = await host.use()
  const trials = await store.listTrialsForAccount(accountId)
  const names = new Map<string, string | null>()
  const views: AccountTrialView[] = []
  for (const trial of trials) {
    views.push(await presentTrial(store, trial, names))
  }
  return views
}

async function presentTrial(store: { getPlan(id: string): Promise<{ name: string } | null> }, trial: TrialRow, names?: Map<string, string | null>): Promise<AccountTrialView> {
  let targetPlanName: string | null = null
  if (trial.targetPlanId) {
    const cached = names?.get(trial.targetPlanId)
    if (cached !== undefined) {
      targetPlanName = cached
    } else {
      targetPlanName = (await store.getPlan(trial.targetPlanId))?.name ?? null
      names?.set(trial.targetPlanId, targetPlanName)
    }
  }
  return accountTrialView(trial, targetPlanName)
}

export function createTrials(host: ModuleHost) {
  return {
    getForAccount: (accountId: string) => readOpenTrial(host, accountId),
    listForAccount: (accountId: string) => listAccountTrials(host, accountId),
    createSetupIntent: (input: { accountId: string; targetPlanId: string; targetInterval: 'month' | 'year'; currency?: string; requestThreeDSecure?: 'automatic' | 'challenge'; mandateOptions?: Record<string, unknown>; allowedPaymentMethodTypes?: string[] }) =>
      host.withLock(`trial-account:${input.accountId}`, () => openSetupIntent(host, input)),
    start: (input: { accountId: string; setupIntentId: string; trialCredits: number; durationHours: number; targetPlanId: string; targetInterval: 'month' | 'year'; stepDownPlanId?: string; autoChargeDiscountCode?: string }) =>
      host.withLock(`trial-account:${input.accountId}`, () => startTrial(host, input)),
    replacePaymentMethod: (input: { accountId: string; setupIntentId: string }) =>
      host.withLock(`trial-account:${input.accountId}`, () => replacePaymentMethod(host, input)),
    switchTargetPlan: (input: { accountId: string; targetPlanId: string; targetInterval: 'month' | 'year' }) =>
      host.withLock(`trial-account:${input.accountId}`, () => switchTargetPlan(host, input)),
    convertNow: (input: { accountId: string }) => host.withLock(`trial-account:${input.accountId}`, () => convertNow(host, input.accountId)),
    cancel: (input: { accountId: string; reason?: string }) => host.withLock(`trial-account:${input.accountId}`, () => cancelTrial(host, input)),
    processDue: (input: { reminderLeadHours?: number; retryDelaysHours?: number[] } = {}) => processDue(host, input),
    completeFromSubscription: (subscription: StripeSubscription) => completeFromSubscription(host, subscription),
    noteSetupFailed: (setupIntent: Record<string, any>) => noteSetupFailed(host, setupIntent),
    noteTrialEnding: (subscription: Record<string, any>) => noteTrialEnding(host, subscription),
  }
}

async function openSetupIntent(host: ModuleHost, input: { accountId: string; targetPlanId: string; targetInterval: 'month' | 'year'; currency?: string; requestThreeDSecure?: 'automatic' | 'challenge'; mandateOptions?: Record<string, unknown>; allowedPaymentMethodTypes?: string[] }) {
  const store = await host.use()
  const account = await store.ensureAccount(input.accountId)
  if (account.blockedAt) {
    throw new PayvoraError('ACCOUNT_BLOCKED')
  }
  if ((await store.countTrialSignals(account.accountId)) >= host.config.trialFailedCardCap) {
    throw new PayvoraError('TRIAL_NOT_ALLOWED', {}, 'Too many failed card attempts.')
  }
  const open = await store.findOpenTrial(account.accountId)
  if (open && (open.status === 'active' || open.status === 'converting')) {
    throw new PayvoraError('INVALID_SUBSCRIPTION_CHANGE', {}, 'A trial is already running.')
  }
  if (open?.status === 'pending_card' && open.setupIntentId) {
    try {
      await host.requireStripe().cancelSetupIntent(open.setupIntentId)
    } catch {
      // The previous SetupIntent may already be canceled.
    }
    await store.updateTrial(open.id, { status: 'canceled', cancelReason: 'replaced' })
  }
  const plan = (await store.getPlan(input.targetPlanId)) ?? (await store.getPlanBySlug(input.targetPlanId))
  if (!plan?.isActive) {
    throw new PayvoraError('PLAN_NOT_FOUND')
  }
  if (input.targetInterval !== 'month' && input.targetInterval !== 'year') {
    throw new PayvoraError('INVALID_INPUT', { field: 'targetInterval' })
  }
  const currency = (input.currency ?? plan.currency).toLowerCase()
  await host.requireSyncedPlanPrice(plan, input.targetInterval, currency)
  const customerId = await host.ensureCustomer(account)
  const intent = await host.requireStripe().createSetupIntent({
    customerId,
    metadata: { accountId: account.accountId, planId: plan.id },
    requestThreeDSecure: input.requestThreeDSecure,
    mandateOptions: input.mandateOptions,
    allowedPaymentMethodTypes: normalizeAllowedPaymentMethodTypes(input.allowedPaymentMethodTypes),
  })
  const trial = await store.insertTrial({ accountId: account.accountId, status: 'pending_card', setupIntentId: intent.id, targetPlanId: plan.id, targetInterval: input.targetInterval, currency })
  return { trial, setupIntentId: intent.id, clientSecret: intent.clientSecret }
}

async function startTrial(host: ModuleHost, input: { accountId: string; setupIntentId: string; trialCredits: number; durationHours: number; targetPlanId: string; targetInterval: 'month' | 'year'; stepDownPlanId?: string; autoChargeDiscountCode?: string }) {
  const store = await host.use()
  const trial = await store.getTrialBySetupIntent(input.setupIntentId)
  if (!trial || trial.accountId !== input.accountId || trial.status !== 'pending_card') {
    throw new PayvoraError('INVALID_INPUT', { field: 'setupIntentId' })
  }
  if (!Number.isSafeInteger(input.trialCredits) || input.trialCredits < 0) {
    throw new PayvoraError('INVALID_AMOUNT', { amount: input.trialCredits })
  }
  if (hasFeature(host, 'credits')) {
    if (input.trialCredits <= 0) throw new PayvoraError('INVALID_AMOUNT', { amount: input.trialCredits })
  } else if (input.trialCredits > 0) {
    requireFeature(host, 'credits')
  }
  if (!Number.isSafeInteger(input.durationHours) || input.durationHours <= 0 || input.durationHours > 24 * 90) {
    throw new PayvoraError('INVALID_INPUT', { field: 'durationHours' })
  }
  const account = await store.getAccount(input.accountId)
  if (!account) {
    throw new PayvoraError('ACCOUNT_NOT_FOUND')
  }
  if (account.blockedAt) {
    throw new PayvoraError('ACCOUNT_BLOCKED')
  }
  if (account.stripeSubscriptionId && account.status !== 'canceled' && account.status !== 'none') {
    throw new PayvoraError('INVALID_SUBSCRIPTION_CHANGE', {}, 'A subscription is already active.')
  }
  const plan = (await store.getPlan(input.targetPlanId)) ?? (await store.getPlanBySlug(input.targetPlanId))
  if (!plan?.isActive) {
    throw new PayvoraError('PLAN_NOT_FOUND')
  }
  if (input.targetInterval !== 'month' && input.targetInterval !== 'year') {
    throw new PayvoraError('INVALID_INPUT', { field: 'targetInterval' })
  }
  const currency = trial.currency ?? plan.currency
  await host.requireSyncedPlanPrice(plan, input.targetInterval, currency)
  let stepDownPlanId: string | null = null
  if (input.stepDownPlanId) {
    const stepDown = (await store.getPlan(input.stepDownPlanId)) ?? (await store.getPlanBySlug(input.stepDownPlanId))
    if (!stepDown?.isActive) {
      throw new PayvoraError('PLAN_NOT_FOUND')
    }
    await host.requireSyncedPlanPrice(stepDown, input.targetInterval, currency)
    stepDownPlanId = stepDown.id
  }
  const intent = await host.requireStripe().retrieveSetupIntent(input.setupIntentId)
  if (intent.status !== 'succeeded' || !intent.paymentMethodId) {
    throw new PayvoraError('INVALID_INPUT', { field: 'setupIntentId' }, 'The card setup has not succeeded.')
  }
  const method = await host.requireStripe().retrievePaymentMethod(intent.paymentMethodId)
  if (host.config.beforeStartTrial) {
    await host.config.beforeStartTrial({ accountId: account.accountId, cardFingerprint: method.fingerprint, cardFunding: method.funding, paymentMethodId: method.id })
  }
  const startsAt = host.config.now().toISOString()
  const endsAt = new Date(host.config.now().getTime() + input.durationHours * 60 * 60 * 1000).toISOString()
  await host.withEvents(() => store.transaction(async () => {
    await store.updateTrial(trial.id, {
      status: 'active',
      paymentMethodId: method.id,
      cardFingerprint: method.fingerprint,
      cardFunding: method.funding,
      targetPlanId: plan.id,
      targetInterval: input.targetInterval,
      trialCredits: input.trialCredits,
      startsAt,
      endsAt,
      stepDownPlanId,
      autoChargeDiscountCode: input.autoChargeDiscountCode ?? null,
    })
    await store.updateAccount(account.accountId, { status: 'trialing', planId: null, billingInterval: input.targetInterval })
    if (input.trialCredits > 0) {
      await host.credits.grant({ accountId: account.accountId, amount: input.trialCredits, reason: 'trial', idempotencyKey: `trial:${trial.id}`, kind: 'grant', metadata: { bucket: 'trial', expiresAt: endsAt } })
    }
    await host.recordEvent({ type: 'trial.started', accountId: account.accountId, correlationId: trial.id, data: { planId: plan.id, endsAt } })
  }))
  return store.getTrial(trial.id)
}

async function replacePaymentMethod(host: ModuleHost, input: { accountId: string; setupIntentId: string }) {
  const store = await host.use()
  const trial = await requireRunningTrial(store, input.accountId)
  const account = await store.getAccount(input.accountId)
  const intent = await host.requireStripe().retrieveSetupIntent(input.setupIntentId)
  if (intent.status !== 'succeeded' || !intent.paymentMethodId) {
    throw new PayvoraError('INVALID_INPUT', { field: 'setupIntentId' }, 'The card setup has not succeeded.')
  }
  if (account?.stripeCustomerId && intent.customerId && intent.customerId !== account.stripeCustomerId) {
    throw new PayvoraError('INVALID_INPUT', { field: 'setupIntentId' }, 'The card setup belongs to another customer.')
  }
  const method = await host.requireStripe().retrievePaymentMethod(intent.paymentMethodId)
  if (host.config.beforeStartTrial) {
    await host.config.beforeStartTrial({ accountId: input.accountId, cardFingerprint: method.fingerprint, cardFunding: method.funding, paymentMethodId: method.id })
  }
  await store.updateTrial(trial.id, { setupIntentId: intent.id, paymentMethodId: method.id, cardFingerprint: method.fingerprint, cardFunding: method.funding })
  return store.getTrial(trial.id)
}

async function switchTargetPlan(host: ModuleHost, input: { accountId: string; targetPlanId: string; targetInterval: 'month' | 'year' }) {
  const store = await host.use()
  const trial = await requireRunningTrial(store, input.accountId)
  const plan = (await store.getPlan(input.targetPlanId)) ?? (await store.getPlanBySlug(input.targetPlanId))
  if (!plan?.isActive) {
    throw new PayvoraError('PLAN_NOT_FOUND')
  }
  if (input.targetInterval !== 'month' && input.targetInterval !== 'year') {
    throw new PayvoraError('INVALID_INPUT', { field: 'targetInterval' })
  }
  const currency = trial.currency ?? plan.currency
  await host.requireSyncedPlanPrice(plan, input.targetInterval, currency)
  await store.updateTrial(trial.id, { targetPlanId: plan.id, targetInterval: input.targetInterval })
  return store.getTrial(trial.id)
}

async function convertNow(host: ModuleHost, accountId: string) {
  const store = await host.use()
  const trial = await requireRunningTrial(store, accountId)
  const result = await chargeTrial(host, trial, false)
  if (result.status === 'requires_action') {
    await store.updateTrial(trial.id, { status: 'converting', nextChargeAt: trial.endsAt })
    return { kind: 'requires_action' as const, clientSecret: result.clientSecret ?? null, subscriptionId: result.subscriptionId, trial: await store.getTrial(trial.id) }
  }
  const subscription = await host.requireStripe().retrieveSubscription(result.subscriptionId)
  await completeFromSubscription(host, subscription)
  return { kind: 'converted' as const, trial: await store.getTrial(trial.id) }
}

async function cancelTrial(host: ModuleHost, input: { accountId: string; reason?: string }) {
  const store = await host.use()
  const trial = await requireRunningTrial(store, input.accountId)
  const account = await store.getAccount(input.accountId)
  await host.withEvents(() => store.transaction(async () => {
    if (hasFeature(host, 'credits')) {
      const expired = await zeroTrialLots(store, input.accountId)
      const balanceAfter = await store.refreshCreditBalance(input.accountId, host.config.now().toISOString())
      if (expired > 0 && !(await store.getLedger(`trial-cancel:${trial.id}`))) {
        await store.insertLedger({ accountId: input.accountId, kind: 'expire', amount: expired, balanceAfter, idempotencyKey: `trial-cancel:${trial.id}`, reason: 'trial_canceled', metadata: { bucket: 'trial', sourceType: 'trial_cancel' } })
        await host.recordEvent({ type: 'credit.expired', accountId: input.accountId, correlationId: trial.id, data: { amount: expired, balanceAfter, reason: 'trial_canceled', idempotencyKey: `trial-cancel:${trial.id}` } })
      }
    }
    await store.updateTrial(trial.id, { status: 'canceled', cancelReason: input.reason ?? 'canceled', nextChargeAt: null })
    if (account?.status === 'trialing' && !account.stripeSubscriptionId) {
      await store.updateAccount(input.accountId, { status: 'none', planId: null })
    }
    await host.recordEvent({ type: 'trial.canceled', accountId: input.accountId, correlationId: trial.id, data: { planId: trial.targetPlanId, endsAt: trial.endsAt } })
  }))
  return store.getTrial(trial.id)
}

async function processDue(host: ModuleHost, input: { reminderLeadHours?: number; retryDelaysHours?: number[] }) {
  const store = await host.use()
  const now = host.config.now()
  const leadHours = input.reminderLeadHours ?? 24
  const delays = (input.retryDelaysHours ?? [24, 48]).filter((hours) => Number.isSafeInteger(hours) && hours > 0)
  const reminded: string[] = []
  const converted: string[] = []
  const failed: string[] = []
  const retrying: string[] = []
  const reminderBefore = new Date(now.getTime() + leadHours * 60 * 60 * 1000).toISOString()
  for (const trial of await store.listTrialsNeedingReminder(reminderBefore, now.toISOString())) {
    await host.withLock(`trial:${trial.id}`, async () => {
      const current = await store.getTrial(trial.id)
      if (!current || current.reminderSentAt || current.status !== 'active') return
      await host.withEvents(() => store.transaction(async () => {
        await store.updateTrial(current.id, { reminderSentAt: now.toISOString() })
        await host.recordEvent({ type: 'trial.reminder_due', accountId: current.accountId, correlationId: current.id, data: { planId: current.targetPlanId, endsAt: current.endsAt } })
      }))
      reminded.push(current.accountId)
    })
  }
  for (const trial of await store.listTrialsDueForCharge(now.toISOString())) {
    await host.withLock(`trial:${trial.id}`, async () => {
      const current = await store.getTrial(trial.id)
      if (!current || (current.status !== 'active' && current.status !== 'converting')) return
      if (current.status === 'converting' && current.nextChargeAt && current.nextChargeAt > now.toISOString()) return
      let outcome: 'converted' | 'failed' | 'retrying'
      try {
        outcome = await attemptCharge(host, current, delays, now)
      } catch (error) {
        const message = error instanceof Error ? error.message : ''
        if (!/declin|insufficient funds/i.test(message)) throw error
        outcome = 'retrying'
      }
      if (outcome === 'converted') converted.push(current.accountId)
      if (outcome === 'failed') failed.push(current.accountId)
      if (outcome === 'retrying') retrying.push(current.accountId)
    })
  }
  return { reminded, converted, failed, retrying }
}

async function attemptCharge(host: ModuleHost, trial: TrialRow, delays: number[], now: Date): Promise<'converted' | 'failed' | 'retrying'> {
  const store = await host.use()
  const attemptNumber = trial.chargeAttempts + 1
  const maxAttempts = delays.length + 1
  try {
    const result = await chargeTrial(host, trial, true, attemptNumber, maxAttempts)
    if (result.status === 'requires_action') {
      if (attemptNumber >= maxAttempts) {
        await failTrialCharge(host, trial, attemptNumber, 'authentication_required')
        return 'failed'
      }
      const wait = delays[attemptNumber - 1] ?? 24
      await store.updateTrial(trial.id, { status: 'converting', chargeAttempts: attemptNumber, lastDeclineCode: 'authentication_required', nextChargeAt: new Date(now.getTime() + wait * 60 * 60 * 1000).toISOString() })
      return 'retrying'
    }
    const subscription = await host.requireStripe().retrieveSubscription(result.subscriptionId)
    await applyConversion(host, subscription)
    return 'converted'
  } catch (error) {
    const declineCode = declineCodeOf(error)
    const retryable = RETRYABLE_DECLINES.has(declineCode)
    if (retryable && attemptNumber < maxAttempts) {
      const wait = delays[attemptNumber - 1] ?? 24
      await store.updateTrial(trial.id, { status: 'converting', chargeAttempts: attemptNumber, lastDeclineCode: declineCode, nextChargeAt: new Date(now.getTime() + wait * 60 * 60 * 1000).toISOString() })
      return 'retrying'
    }
    await failTrialCharge(host, trial, attemptNumber, declineCode)
    return 'failed'
  }
}

async function failTrialCharge(host: ModuleHost, trial: TrialRow, attemptNumber: number, declineCode: string): Promise<void> {
  const store = await host.use()
  const account = await store.getAccount(trial.accountId)
  await host.withEvents(() => store.transaction(async () => {
    await store.updateTrial(trial.id, { status: 'failed', chargeAttempts: attemptNumber, lastDeclineCode: declineCode, nextChargeAt: null })
    if (account?.status === 'trialing' && !account.stripeSubscriptionId) {
      await store.updateAccount(trial.accountId, { status: 'none', planId: null })
    }
    await host.recordEvent({ type: 'trial.charge_failed', accountId: trial.accountId, correlationId: trial.id, data: { planId: trial.targetPlanId, endsAt: trial.endsAt, declineCode } })
  }))
}

async function chargeTrial(host: ModuleHost, trial: TrialRow, offSession: boolean, attemptNumber = trial.chargeAttempts + 1, maxAttempts = 3) {
  const store = await host.use()
  const account = await store.getAccount(trial.accountId)
  if (!account) {
    throw new PayvoraError('ACCOUNT_NOT_FOUND')
  }
  const stepDownPlanId = offSession && attemptNumber >= maxAttempts ? trial.stepDownPlanId : null
  const planId = stepDownPlanId ?? trial.targetPlanId
  const plan = planId ? await store.getPlan(planId) : null
  if (!plan) {
    throw new PayvoraError('PLAN_NOT_FOUND')
  }
  const interval = trial.targetInterval === 'year' ? 'year' : 'month'
  const price = await host.requireSyncedPlanPrice(plan, interval, trial.currency ?? plan.currency)
  if (!trial.paymentMethodId || !account.stripeCustomerId) {
    throw new PayvoraError('INVALID_INPUT', { field: 'paymentMethodId' })
  }
  const promotionCodeId = await promotionFor(host, trial, plan.id, price.currency)
  const created = await taxedSubscriptionOffSession(host, {
    customerId: account.stripeCustomerId,
    priceId: price.stripePriceId,
    paymentMethodId: trial.paymentMethodId,
    offSession,
    promotionCodeId,
    idempotencyKey: `trial-charge:${trial.id}:${attemptNumber}:${plan.id}`,
    metadata: {
      accountId: trial.accountId,
      planId: plan.id,
      billingInterval: interval,
      payvora_trial_id: trial.id,
      creditsPerPeriod: String(plan.creditsPerPeriod),
    },
  })
  if (plan.billingThresholdMinor && plan.billingThresholdMinor > 0 && created.subscriptionId) {
    await host.requireStripe().updateSubscription({ subscriptionId: created.subscriptionId, billingThresholdMinor: plan.billingThresholdMinor })
  }
  return created
}

async function completeFromSubscription(host: ModuleHost, subscription: StripeSubscription): Promise<void> {
  const trialId = subscription.metadata?.payvora_trial_id
  if (!trialId) return
  await host.withLock(`trial:${trialId}`, () => applyConversion(host, subscription))
}

async function applyConversion(host: ModuleHost, subscription: StripeSubscription): Promise<void> {
  const trialId = subscription.metadata?.payvora_trial_id
  if (!trialId) return
  const store = await host.use()
  const trial = await store.getTrial(trialId)
  if (!trial || trial.status === 'converted' || trial.status === 'canceled' || trial.status === 'failed') return
  const planId = subscription.metadata.planId || trial.targetPlanId
  const plan = planId ? await store.getPlan(planId) : null
  if (!plan) return
  const interval = subscription.metadata.billingInterval === 'year' ? 'year' : 'month'
  const periodEnd = subscription.current_period_end ? new Date(subscription.current_period_end * 1000).toISOString() : null
  await host.withEvents(() => store.transaction(async () => {
    const fresh = await store.getTrial(trialId)
    if (!fresh || fresh.status === 'converted') return
    if (hasFeature(host, 'credits')) {
      const expired = await zeroTrialLots(store, trial.accountId)
      if (expired > 0 && !(await store.getLedger(`trial-convert-lots:${trial.id}`))) {
        const afterExpire = await store.refreshCreditBalance(trial.accountId, host.config.now().toISOString())
        await store.insertLedger({ accountId: trial.accountId, kind: 'expire', amount: expired, balanceAfter: afterExpire, idempotencyKey: `trial-convert-lots:${trial.id}`, reason: 'trial_converted', metadata: { bucket: 'trial' } })
      }
    }
    await store.updateAccount(trial.accountId, {
      stripeCustomerId: subscription.customer,
      stripeSubscriptionId: subscription.id,
      planId: plan.id,
      status: 'active',
      billingInterval: interval,
      currentPeriodEnd: periodEnd,
      cancelAtPeriodEnd: false,
    })
    await releaseSubscriptionCredits(host, {
      accountId: trial.accountId,
      plan,
      interval,
      catalogEntryId: subscription.metadata.catalogEntryId || null,
      subscriptionId: subscription.id,
      idempotencyKey: `trial-convert:${trial.id}`,
      reason: 'trial_conversion',
      periodStart: host.config.now().toISOString(),
      periodEnd,
    })
    await store.updateTrial(trial.id, { status: 'converted', nextChargeAt: null, targetPlanId: plan.id })
    const trialTax = { ...machineChargeTax(0, host.config.stripe.tax), taxStatus: subscription.metadata.untaxedCode ? 'untaxed' as const : host.config.stripe.tax.mode === 'stripe_tax' ? 'unknown' as const : 'not_applicable' as const }
    await store.insertPayment({ accountId: trial.accountId, type: 'initial', amountCents: 0, currency: trial.currency ?? plan.currency, providerObjectId: subscription.id, planId: plan.id, channel: 'trial', metadata: { trialId: trial.id, grantKey: `trial-convert:${trial.id}`, ...(subscription.metadata.untaxedCode ? { untaxedCode: subscription.metadata.untaxedCode } : {}) }, ...storedTax(trialTax) })
    await host.recordEvent({ type: 'trial.converted', accountId: trial.accountId, correlationId: trial.id, data: { planId: plan.id, endsAt: periodEnd } })
    await host.recordEvent({ type: 'subscription.created', accountId: trial.accountId, correlationId: trial.id, data: { planId: plan.id, billingInterval: interval, stripeSubscriptionId: subscription.id, ...taxEventData(trialTax) } })
  }))
}

async function noteSetupFailed(host: ModuleHost, setupIntent: Record<string, any>): Promise<void> {
  const store = await host.use()
  const setupIntentId = String(setupIntent.id ?? '')
  const trial = setupIntentId ? await store.getTrialBySetupIntent(setupIntentId) : null
  const accountId = String(setupIntent.metadata?.accountId ?? trial?.accountId ?? '')
  if (!accountId) return
  const declineCode = String(setupIntent.last_setup_error?.decline_code ?? setupIntent.last_setup_error?.code ?? 'card_declined')
  const fingerprint = setupIntent.last_setup_error?.payment_method?.card?.fingerprint ?? null
  await host.withEvents(() => store.transaction(async () => {
    await store.insertTrialSignal({ accountId, setupIntentId, cardFingerprint: typeof fingerprint === 'string' ? fingerprint : null, declineCode })
    await host.recordEvent({ type: 'trial.setup_failed', accountId, correlationId: setupIntentId || accountId, data: { declineCode, setupIntentId: setupIntentId || null } })
  }))
  if ((await store.countTrialSignals(accountId)) >= host.config.trialFailedCardCap && setupIntentId) {
    try {
      await host.requireStripe().cancelSetupIntent(setupIntentId)
    } catch {
      // The SetupIntent may already be canceled.
    }
    if (trial?.status === 'pending_card') {
      await store.updateTrial(trial.id, { status: 'failed', lastDeclineCode: declineCode, cancelReason: 'card_testing' })
    }
  }
}

async function noteTrialEnding(host: ModuleHost, subscription: Record<string, any>): Promise<void> {
  const accountId = subscription.metadata?.accountId as string | undefined
  if (!accountId) return
  const store = await host.use()
  const period = subscription.current_period_end ? new Date(Number(subscription.current_period_end) * 1000).toISOString() : null
  await host.withEvents(() => store.transaction(async () => {
    await host.recordEvent({
      type: 'trial.ending_soon',
      accountId,
      correlationId: String(subscription.id ?? accountId),
      data: { planId: subscription.metadata?.planId ?? null, endsAt: period },
    })
  }))
}

async function requireRunningTrial(store: Awaited<ReturnType<ModuleHost['use']>>, accountId: string): Promise<TrialRow> {
  const trial = await store.findOpenTrial(accountId)
  if (!trial || (trial.status !== 'active' && trial.status !== 'converting')) {
    throw new PayvoraError('INVALID_SUBSCRIPTION_CHANGE', {}, 'No running trial.')
  }
  return trial
}

async function zeroTrialLots(store: Awaited<ReturnType<ModuleHost['use']>>, accountId: string): Promise<number> {
  let amount = 0
  for (const lot of await store.listCreditLots(accountId)) {
    if (lot.bucket !== 'trial' || lot.remainingAmount <= 0) continue
    amount += lot.remainingAmount
    await store.updateCreditLot(lot.id, { remainingAmount: 0 })
  }
  return amount
}

async function promotionFor(host: ModuleHost, trial: TrialRow, planId: string, currency: string): Promise<string | undefined> {
  if (!trial.autoChargeDiscountCode) return undefined
  try {
    const discount = await host.discounts.validate({ code: trial.autoChargeDiscountCode, context: 'subscription', planId, accountId: trial.accountId, userId: trial.accountId, currency })
    return discount?.stripePromotionCodeId ?? undefined
  } catch {
    return undefined
  }
}

function declineCodeOf(error: unknown): string {
  if (!isPayvoraError(error)) return 'charge_failed'
  const declineCode = error.details.declineCode
  if (typeof declineCode === 'string' && declineCode) return declineCode
  if (/insufficient funds/i.test(error.message)) return 'insufficient_funds'
  return error.code === 'CARD_DECLINED' ? 'card_declined' : error.code
}
