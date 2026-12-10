import assert from 'node:assert/strict'
import test from 'node:test'
import { RealStripe } from '../dist/stripe/real.js'
import { createTestPayvora } from '../dist/testing/index.js'

const urls = { successUrl: 'https://app.test/success', cancelUrl: 'https://app.test/cancel' }
const NOTICE = 'Exclusive prices can change what existing customers pay.'

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status })
}

test('reconcile reports tax gaps and enables existing subscriptions only with the flag', async () => {
  const { payvora, stripe } = await createTestPayvora({ tax: { mode: 'stripe_tax', defaultTaxBehavior: 'exclusive' }, channels: ['checkout'] })
  const plan = await payvora.catalog.upsertPlan({ slug: 'starter', name: 'Starter', creditsPerPeriod: 100, displayOrder: 1, fullMonthlyListAmountCents: 1000, discountedMonthlyAmountCents: 1000, annualDisplayMonthlyAmountCents: 1000 })
  await payvora.catalog.syncPlan(plan.id)
  const session = await payvora.checkout.createSubscription({ accountId: 'ws_tax', planId: plan.id, billingInterval: 'month', ...urls })
  await payvora.webhooks.handleEvent(stripe.completeCheckout(session.id))
  const account = await payvora.accounts.get('ws_tax')
  const subscriptionId = account?.stripeSubscriptionId ?? ''
  const customerId = account?.stripeCustomerId ?? ''
  const subscription = stripe.subscriptions.get(subscriptionId)
  assert.ok(subscription)
  subscription.automaticTax = false
  const synced = [...stripe.prices.values()].find((price) => price.active && price.lookupKey?.includes('month'))
  assert.ok(synced)
  delete synced.taxBehavior
  stripe.customerTax.set(customerId, 'unrecognized_location')

  const dry = await payvora.reconcile({ dryRun: true })
  assert.equal(dry.tax?.notice, NOTICE)
  assert.equal(dry.tax?.enableOnExistingSubscriptions, false)
  assert.deepEqual(dry.tax?.enabledSubscriptionIds, [])
  assert.ok(dry.findings.some((row) => row.code === 'SUBSCRIPTION_TAX_DISABLED' && row.detail === subscriptionId))
  assert.ok(dry.findings.some((row) => row.code === 'PRICE_TAX_UNSPECIFIED' && row.detail === synced.id))
  assert.ok(dry.findings.some((row) => row.code === 'CUSTOMER_TAX_LOCATION_MISSING' && row.detail === customerId))
  assert.equal(stripe.subscriptions.get(subscriptionId)?.automaticTax, false)

  const applied = await payvora.reconcile({ dryRun: false })
  assert.equal(stripe.subscriptions.get(subscriptionId)?.automaticTax, false)
  assert.deepEqual(applied.tax?.enabledSubscriptionIds, [])
  const replacement = [...stripe.prices.values()].find((price) => price.active && price.lookupKey?.includes('month') && price.taxBehavior === 'exclusive')
  assert.ok(replacement)
  assert.notEqual(replacement.id, synced.id)
  const afterApply = await payvora.reconcile({ dryRun: true })
  assert.equal(afterApply.findings.some((row) => row.code === 'PRICE_TAX_UNSPECIFIED'), false)

  const enabled = await payvora.reconcile({ dryRun: true, enableTaxOnExistingSubscriptions: true })
  assert.equal(enabled.tax?.notice, NOTICE)
  assert.equal(enabled.tax?.enableOnExistingSubscriptions, true)
  assert.deepEqual(enabled.tax?.enabledSubscriptionIds, [subscriptionId])
  assert.equal(stripe.subscriptions.get(subscriptionId)?.automaticTax, true)
  const settled = await payvora.reconcile({ dryRun: true })
  assert.equal(settled.findings.some((row) => row.code === 'SUBSCRIPTION_TAX_DISABLED'), false)
  await payvora.close()
})

test('doctor warns about Stripe Tax setup, untaxed charges, and machine payments without failing', async () => {
  const off = await createTestPayvora()
  assert.equal((await off.payvora.doctor()).checks.some((check) => check.id === 'tax_settings'), false)
  await off.payvora.close()

  const { payvora, stripe } = await createTestPayvora({ tax: { mode: 'stripe_tax', defaultTaxBehavior: 'exclusive' }, channels: ['checkout', 'spt', 'mpp'] })
  const healthy = await payvora.doctor()
  assert.equal(healthy.ok, true)
  assert.equal(healthy.checks.find((check) => check.id === 'tax_settings')?.level, 'pass')
  assert.equal(healthy.checks.find((check) => check.id === 'tax_head_office')?.level, 'pass')
  assert.equal(healthy.checks.find((check) => check.id === 'tax_registration')?.level, 'pass')
  const machine = healthy.checks.find((check) => check.code === 'TAX_MACHINE_CHARGE_UNTAXED')
  assert.equal(machine?.level, 'warn')
  assert.match(machine?.detail ?? '', /SPT and MPP/)
  assert.match(machine?.detail ?? '', /Checkout/)
  assert.match(machine?.detail ?? '', /outside Payvora/)

  stripe.taxSettingsStatus = 'pending'
  stripe.taxHeadOfficePresent = false
  stripe.taxRegistrations = []
  const plan = await payvora.catalog.upsertPlan({ slug: 'starter', name: 'Starter', creditsPerPeriod: 100, displayOrder: 1, fullMonthlyListAmountCents: 1000, discountedMonthlyAmountCents: 1000, annualDisplayMonthlyAmountCents: 1000 })
  await payvora.catalog.syncPlan(plan.id)
  const synced = [...stripe.prices.values()].find((price) => price.active)
  assert.ok(synced)
  delete synced.taxBehavior
  await payvora.store.insertPayment({ accountId: 'ws_tax', type: 'initial', amountCents: 1000, currency: 'usd', taxStatus: 'untaxed' })
  const report = await payvora.doctor()
  assert.equal(report.ok, true)
  const codes = report.checks.map((check) => check.code).filter(Boolean)
  for (const code of ['TAX_SETTINGS_INACTIVE', 'TAX_HEAD_OFFICE_MISSING', 'TAX_REGISTRATION_MISSING', 'TAX_PRICE_UNSPECIFIED', 'TAX_UNTAXED_CHARGE', 'TAX_MACHINE_CHARGE_UNTAXED']) {
    assert.ok(codes.includes(code), code)
  }
  const fixes = report.checks.filter((check) => check.code).map((check) => check.detail ?? '')
  assert.ok(fixes.every((line) => line.length > 0 && !line.includes('\n')))
  await payvora.close()
})

test('enabling tax on an existing subscription is a separate Stripe call', async () => {
  const calls: Array<{ url: string; method: string; body: string }> = []
  const stripe = new RealStripe({
    secretKey: 'sk_test_mock',
    fetchImpl: (async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url)
      const method = init?.method ?? 'GET'
      const body = typeof init?.body === 'string' ? init.body : ''
      calls.push({ url: target, method, body })
      if (target.includes('/prices/price_old') && method === 'GET') return json({ id: 'price_old', tax_behavior: 'unspecified', lookup_key: 'plan_month' })
      if (target.includes('/tax/settings') && method === 'GET') return json({ status: 'pending', head_office: { address: {} } })
      if (target.includes('/tax/registrations') && method === 'GET') return json({ data: [] })
      if (target.includes('/subscriptions/sub_off') && method === 'GET') return json({ id: 'sub_off', customer: 'cus_1', status: 'active', items: { data: [{ id: 'si_1', price: { id: 'price_old' } }] }, metadata: {} })
      if (target.includes('/subscriptions/sub_off') && method === 'POST') return json({ id: 'sub_off', customer: 'cus_1', status: 'active', automatic_tax: { enabled: body.includes('automatic_tax') }, items: { data: [{ id: 'si_1', price: { id: 'price_old' } }] }, metadata: {} })
      return json({ id: 'missing' }, 404)
    }) as typeof fetch,
  })
  const price = await stripe.retrievePrice('price_old')
  assert.equal(price.taxBehavior, 'unspecified')
  const settings = await stripe.retrieveTaxSettings()
  assert.equal(settings.status, 'pending')
  assert.equal(settings.headOfficePresent, false)
  assert.deepEqual(await stripe.listTaxRegistrations(), [])
  await stripe.updateSubscription({ subscriptionId: 'sub_off', metadata: { kept: '1' } })
  const update = calls.find((call) => call.url.includes('/subscriptions/sub_off') && call.method === 'POST')
  assert.equal(decodeURIComponent(update?.body ?? '').includes('automatic_tax'), false)
  await stripe.enableSubscriptionAutomaticTax('sub_off')
  const enabled = calls.filter((call) => call.url.includes('/subscriptions/sub_off') && call.method === 'POST').at(-1)
  assert.match(decodeURIComponent(enabled?.body ?? ''), /automatic_tax\[enabled\]=true/)
})

test('doctor ignores an old untaxed charge and an untaxed refund', async () => {
  const clock = { now: new Date('2026-06-01T00:00:00.000Z') }
  const { payvora } = await createTestPayvora({ tax: { mode: 'stripe_tax', defaultTaxBehavior: 'inclusive' }, channels: ['checkout'], now: () => clock.now })
  await payvora.store.insertPayment({ accountId: 'ws_old', type: 'refund', amountCents: 100, currency: 'usd', taxStatus: 'untaxed' })
  assert.equal((await payvora.doctor()).checks.some((check) => check.code === 'TAX_UNTAXED_CHARGE'), false)
  await payvora.store.insertPayment({ accountId: 'ws_old', type: 'initial', amountCents: 100, currency: 'usd', taxStatus: 'untaxed' })
  assert.equal((await payvora.doctor()).checks.some((check) => check.code === 'TAX_UNTAXED_CHARGE'), true)
  clock.now = new Date('2026-07-02T00:00:00.000Z')
  assert.equal((await payvora.doctor()).checks.some((check) => check.code === 'TAX_UNTAXED_CHARGE'), false)
  await payvora.close()
})

test('doctor warns for an expired registration and names machine payments only when those channels are on', async () => {
  const checkout = await createTestPayvora({ tax: { mode: 'stripe_tax', defaultTaxBehavior: 'exclusive' }, channels: ['checkout'] })
  assert.equal((await checkout.payvora.doctor()).checks.some((check) => check.code === 'TAX_MACHINE_CHARGE_UNTAXED'), false)
  await checkout.payvora.close()

  const spt = await createTestPayvora({ tax: { mode: 'stripe_tax', defaultTaxBehavior: 'exclusive' }, channels: ['spt'] })
  const machine = (await spt.payvora.doctor()).checks.find((check) => check.code === 'TAX_MACHINE_CHARGE_UNTAXED')
  assert.match(machine?.detail ?? '', /SPT/)
  assert.match(machine?.detail ?? '', /Checkout/)
  assert.match(machine?.detail ?? '', /outside Payvora/)
  spt.stripe.taxRegistrations = [{ id: 'taxreg_old', status: 'expired' }]
  const report = await spt.payvora.doctor()
  assert.equal(report.ok, true)
  assert.equal(report.checks.find((check) => check.code === 'TAX_REGISTRATION_MISSING')?.level, 'warn')
  await spt.payvora.close()
})

test('reconcile ignores a canceled subscription and a known tax location', async () => {
  const { payvora, stripe } = await createTestPayvora({ tax: { mode: 'stripe_tax', defaultTaxBehavior: 'exclusive' }, channels: ['checkout'] })
  const plan = await payvora.catalog.upsertPlan({ slug: 'starter', name: 'Starter', creditsPerPeriod: 100, displayOrder: 1, fullMonthlyListAmountCents: 1000, discountedMonthlyAmountCents: 1000, annualDisplayMonthlyAmountCents: 1000 })
  await payvora.catalog.syncPlan(plan.id)
  const session = await payvora.checkout.createSubscription({ accountId: 'ws_done', planId: plan.id, billingInterval: 'month', ...urls })
  await payvora.webhooks.handleEvent(stripe.completeCheckout(session.id))
  const account = await payvora.accounts.get('ws_done')
  const subscriptionId = account?.stripeSubscriptionId ?? ''
  const customerId = account?.stripeCustomerId ?? ''
  stripe.subscriptions.get(subscriptionId)!.automaticTax = false
  await payvora.store.updateAccount('ws_done', { status: 'canceled' })
  stripe.customerTax.set(customerId, 'not_collecting')
  const notCollecting = await payvora.reconcile({ dryRun: true })
  assert.equal(notCollecting.findings.some((row) => row.code === 'SUBSCRIPTION_TAX_DISABLED'), false)
  assert.equal(notCollecting.findings.some((row) => row.code === 'CUSTOMER_TAX_LOCATION_MISSING'), false)
  stripe.customerTax.set(customerId, 'supported')
  const supported = await payvora.reconcile({ dryRun: true })
  assert.equal(supported.findings.some((row) => row.code === 'CUSTOMER_TAX_LOCATION_MISSING'), false)
  await payvora.close()
})

test('a missing Stripe price is unspecified and a failed lookup does not stop reconcile', async () => {
  const { payvora, stripe } = await createTestPayvora({ tax: { mode: 'stripe_tax', defaultTaxBehavior: 'exclusive' }, channels: ['checkout'] })
  const plan = await payvora.catalog.upsertPlan({ slug: 'starter', name: 'Starter', creditsPerPeriod: 100, displayOrder: 1, fullMonthlyListAmountCents: 1000, discountedMonthlyAmountCents: 1000, annualDisplayMonthlyAmountCents: 1000 })
  await payvora.catalog.syncPlan(plan.id)
  const session = await payvora.checkout.createSubscription({ accountId: 'ws_missing', planId: plan.id, billingInterval: 'month', ...urls })
  await payvora.webhooks.handleEvent(stripe.completeCheckout(session.id))
  const account = await payvora.accounts.get('ws_missing')
  const subscriptionId = account?.stripeSubscriptionId ?? ''
  const synced = [...stripe.prices.values()].find((price) => price.active && price.lookupKey?.includes('month'))
  assert.ok(synced)
  stripe.prices.delete(synced.id)
  const doctor = await payvora.doctor()
  assert.equal(doctor.ok, true)
  assert.equal(doctor.checks.find((check) => check.code === 'TAX_PRICE_UNSPECIFIED')?.level, 'warn')
  const dry = await payvora.reconcile({ dryRun: true })
  assert.ok(dry.findings.some((row) => row.code === 'PRICE_TAX_UNSPECIFIED' && row.detail === synced.id))
  stripe.retrieveSubscription = async () => {
    throw new Error('subscription down')
  }
  stripe.retrieveCustomerTax = async () => {
    throw new Error('customer down')
  }
  const failed = await payvora.reconcile({ dryRun: false, enableTaxOnExistingSubscriptions: true })
  assert.equal(failed.tax?.enableOnExistingSubscriptions, true)
  assert.deepEqual(failed.tax?.enabledSubscriptionIds, [])
  assert.equal(stripe.subscriptions.get(subscriptionId)?.automaticTax, true)
  assert.equal(typeof failed.expiredLots, 'number')
  await payvora.close()
})

test('apply replaces an unspecified contract price and leaves subscription tax off', async () => {
  const { payvora, stripe } = await createTestPayvora({ tax: { mode: 'stripe_tax', defaultTaxBehavior: 'exclusive' }, channels: ['checkout'] })
  const created = await payvora.admin.createCustomContract({
    accountId: 'ws_contract',
    name: 'Wire',
    creditsPerPeriod: 50,
    unitAmountMinor: 1000,
    currency: 'usd',
    interval: 'month',
    collectionMethod: 'send_invoice',
  })
  const contract = created.contract as { id: string; stripePriceId: string; stripeSubscriptionId: string }
  const price = stripe.prices.get(contract.stripePriceId)
  assert.ok(price)
  delete price.taxBehavior
  const subscription = stripe.subscriptions.get(contract.stripeSubscriptionId)
  assert.ok(subscription)
  subscription.automaticTax = false
  const applied = await payvora.reconcile({ dryRun: false })
  assert.equal(stripe.subscriptions.get(contract.stripeSubscriptionId)?.automaticTax, false)
  assert.deepEqual(applied.tax?.enabledSubscriptionIds, [])
  const stored = await payvora.store.getCustomContract(contract.id)
  assert.notEqual(stored?.stripePriceId, contract.stripePriceId)
  assert.equal(stripe.prices.get(String(stored?.stripePriceId))?.taxBehavior, 'exclusive')
  await payvora.close()
})
