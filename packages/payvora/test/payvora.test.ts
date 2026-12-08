import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { RealStripe } from '../dist/stripe/real.js'
import { createPayvoraHandler } from '../dist/http/index.js'
import { createBuyer } from '../dist/buyer/index.js'
import { createMcpServer } from '../dist/mcp/index.js'
import { readManifest } from '../dist/manifest/index.js'
import { createTestPayvora, signStripeHeader } from '../dist/testing/index.js'
import { doctorCommand, infoCommand, initCommand, migrateCommand, migrateStatusCommand, reconcileCommand } from '../dist/cli/commands.js'
import { main as cliMain } from '../dist/cli/main.js'
import { createPayvora, defineService } from '../dist/server/index.js'
import { toPg } from '../dist/storage/driver.js'
import { PayvoraError } from '../dist/errors.js'

const urls = { successUrl: 'https://app.test/success', cancelUrl: 'https://app.test/cancel' }

async function starterFixture() {
  const ctx = await createTestPayvora()
  const plan = await ctx.payvora.catalog.upsertPlan({
    slug: 'starter',
    name: 'Starter',
    creditsPerPeriod: 1000,
    fullMonthlyListAmountCents: 3900,
    discountedMonthlyAmountCents: 2900,
    annualDisplayMonthlyAmountCents: 1900,
    topUpPackCredits: 500,
    topUpPackAmountCents: 900,
  })
  await ctx.payvora.catalog.syncPlan(plan.id)
  return { ...ctx, plan }
}

test('catalog, checkout, credits, renewal replay, and refunds', async () => {
  const { payvora, stripe, plan } = await starterFixture()
  const listed = await payvora.catalog.listPublicPlans()
  assert.equal(listed.length, 1)
  assert.equal(listed[0]?.monthly.promotionalAmountCents, 2900)
  assert.equal(listed[0]?.yearly.promotionalAmountCents, 1900)
  assert.equal(listed[0]?.yearly.billedAmountCents, 22800)

  const session = await payvora.checkout.createSubscription({ accountId: 'ws_1', planId: plan.id, billingInterval: 'month', userId: 'user_1', ...urls })
  assert.ok(session.url.includes('checkout.stripe.test'))
  const event = stripe.completeCheckout(session.id)
  await payvora.webhooks.handleEvent(event)
  await payvora.webhooks.handleEvent(event)
  assert.equal((await payvora.accounts.get('ws_1'))?.creditsBalance, 1000)

  const raw = JSON.stringify(stripe.emitRenewal((await payvora.accounts.get('ws_1'))!.stripeSubscriptionId!))
  const header = signStripeHeader('whsec_test', raw)
  await payvora.webhooks.handleRaw(raw, header)
  await payvora.webhooks.handleRaw(raw, header)
  assert.equal((await payvora.accounts.get('ws_1'))?.creditsBalance, 2000)

  assert.equal((await payvora.credits.tryDebit({ accountId: 'ws_1', amount: 100, reason: 'generation', idempotencyKey: 'debit-1' })).balanceAfter, 1900)
  assert.equal((await payvora.credits.tryDebit({ accountId: 'ws_1', amount: 100, reason: 'generation', idempotencyKey: 'debit-1' })).replayed, true)
  await assert.rejects(() => payvora.credits.tryDebit({ accountId: 'ws_1', amount: 99999, reason: 'too much', idempotencyKey: 'too-much' }), (error: PayvoraError) => error.code === 'INSUFFICIENT_CREDITS')

  await payvora.credits.tryDebit({ accountId: 'ws_1', amount: 1900, reason: 'drain', idempotencyKey: 'drain' })
  const topped = await payvora.credits.tryDebitWithAutoTopUp({ accountId: 'ws_1', amount: 200, reason: 'generation', idempotencyKey: 'top' })
  assert.equal(topped.balanceAfter, 300)
  await payvora.credits.refund({ accountId: 'ws_1', amount: 50, reason: 'failed generation', idempotencyKey: 'refund-1' })
  assert.equal((await payvora.accounts.get('ws_1'))?.creditsBalance, 350)

  const yearly = await payvora.checkout.createSubscription({ accountId: 'ws_year', planId: plan.id, billingInterval: 'year', ...urls })
  await payvora.webhooks.handleEvent(stripe.completeCheckout(yearly.id))
  assert.equal((await payvora.accounts.get('ws_year'))?.creditsBalance, 12000)
  await payvora.close()
})

test('credit packs, one-time prices, cancel lock, and subscription lifecycle', async () => {
  const { payvora, stripe, plan } = await starterFixture()
  const session = await payvora.checkout.createSubscription({ accountId: 'ws_2', planId: plan.id, billingInterval: 'month', ...urls })
  await payvora.webhooks.handleEvent(stripe.completeCheckout(session.id))
  const pack = await payvora.catalog.upsertCreditPackage({ slug: 'pack-100', name: '100 credits', creditsAmount: 100, amountCents: 500 })
  await payvora.catalog.syncCreditPackage(pack.id)
  const packSession = await payvora.checkout.createCreditPackage({ accountId: 'ws_2', packageId: pack.id, ...urls })
  await payvora.webhooks.handleEvent(stripe.completeCheckout(packSession.id))
  assert.equal((await payvora.accounts.get('ws_2'))?.creditsBalance, 1100)

  const once = await payvora.catalog.upsertOneTimePrice({ slug: 'export', name: 'Export', amountCents: 1500, creditsGranted: 25 })
  await payvora.catalog.syncOneTimePrice(once.id)
  const onceSession = await payvora.checkout.createOneTime({ accountId: 'ws_2', priceId: once.id, ...urls })
  await payvora.webhooks.handleEvent(stripe.completeCheckout(onceSession.id))
  assert.equal((await payvora.accounts.get('ws_2'))?.creditsBalance, 1125)

  const pro = await payvora.catalog.upsertPlan({ slug: 'pro', name: 'Pro', creditsPerPeriod: 5000, fullMonthlyListAmountCents: 9900, discountedMonthlyAmountCents: 9900, annualDisplayMonthlyAmountCents: 7900 })
  await payvora.catalog.syncPlan(pro.id)
  const upgraded = await payvora.subscriptions.change({ accountId: 'ws_2', planId: pro.id, billingInterval: 'month', intent: 'upgrade' })
  assert.equal(upgraded.kind, 'applied')
  assert.equal((await payvora.accounts.get('ws_2'))?.planId, pro.id)
  assert.equal((await payvora.accounts.get('ws_2'))?.creditsBalance, 6125)

  const scheduled = await payvora.subscriptions.change({ accountId: 'ws_2', planId: plan.id, billingInterval: 'month', intent: 'downgrade' })
  assert.equal(scheduled.account?.pendingDowngradePlanId, plan.id)
  assert.equal((await payvora.accounts.get('ws_2'))?.planId, pro.id)
  const subId = (await payvora.accounts.get('ws_2'))!.stripeSubscriptionId!
  await payvora.webhooks.handleEvent(stripe.emitSubscriptionUpdated(subId, { current_period_end: 10 }))
  await payvora.subscriptions.applyDueDowngrades()
  assert.equal((await payvora.accounts.get('ws_2'))?.planId, plan.id)
  assert.equal((await payvora.accounts.get('ws_2'))?.pendingDowngradePlanId, null)

  await payvora.webhooks.handleEvent(stripe.emitSubscriptionUpdated(subId, { cancel_at_period_end: true }))
  await assert.rejects(() => payvora.checkout.createCreditPackage({ accountId: 'ws_2', packageId: pack.id, ...urls }), (error: PayvoraError) => error.code === 'CREDIT_PACK_PURCHASE_NOT_ALLOWED')
  await assert.rejects(() => payvora.accounts.updateSettings({ accountId: 'ws_2', autoPurchaseExtraCredits: true }), (error: PayvoraError) => error.code === 'AUTO_TOP_UP_NOT_ALLOWED')
  const portal = await payvora.portal.createSession({ accountId: 'ws_2', returnUrl: 'https://app.test/billing' })
  assert.ok(portal.url.includes('billing.stripe.test'))
  const payments = await payvora.admin.listPayments('ws_2')
  assert.ok(payments.length >= 2)
  await payvora.close()
})

test('discount codes are single use and sync to Stripe', async () => {
  const { payvora, stripe, plan } = await starterFixture()
  const discount = await payvora.discounts.upsert({ code: 'SAVE100', kind: 'percent', percentOff: 100, usageMode: 'single_global' })
  await payvora.discounts.sync(discount.id)
  const session = await payvora.checkout.createSubscription({ accountId: 'ws_d', planId: plan.id, billingInterval: 'month', userId: 'user_d', promotionCode: 'SAVE100', ...urls })
  await payvora.webhooks.handleEvent(stripe.completeCheckout(session.id))
  assert.equal((await payvora.accounts.get('ws_d'))?.creditsBalance, 1000)
  await assert.rejects(() => payvora.discounts.validate({ code: 'SAVE100', context: 'subscription', planId: plan.id, userId: 'other' }), (error: PayvoraError) => error.code === 'DISCOUNT_ALREADY_USED')
  await payvora.close()
})

test('guest quote, checkout fulfillment, conflict, and buyer', async () => {
  const { payvora, stripe } = await createTestPayvora()
  await payvora.registerService({
    id: 'echo',
    version: '1.0',
    description: 'Echo a prompt',
    inputSchema: { type: 'object', required: ['prompt'], properties: { prompt: { type: 'string', maxLength: 100 } }, additionalProperties: false },
    pricing: { type: 'fixed', amountMinor: 500, currency: 'usd' },
    fulfillment: { mode: 'sync', handler: async (input) => ({ echo: input.prompt }) },
  })
  await payvora.registerService({
    id: 'later',
    version: '1.0',
    description: 'Async echo',
    inputSchema: { type: 'object', required: ['prompt'], properties: { prompt: { type: 'string' } }, additionalProperties: false },
    pricing: { type: 'fixed', amountMinor: 700, currency: 'usd' },
    fulfillment: { mode: 'async', handler: async (input) => ({ later: input.prompt }) },
  })
  await assert.rejects(() => payvora.quotes.create({ serviceId: 'echo', input: { prompt: 'x'.repeat(200) } }), (error: PayvoraError) => error.code === 'INVALID_INPUT')
  await assert.rejects(() => payvora.quotes.create({ serviceId: 'echo', input: { prompt: 'hi' }, maxTotalMinor: 100 }), (error: PayvoraError) => error.code === 'BUDGET_EXCEEDED')
  const quote = await payvora.quotes.create({ serviceId: 'echo', input: { prompt: 'hi' } })
  const order = await payvora.orders.create({ quoteId: quote.id, idempotencyKey: 'ord-1' })
  assert.ok(order.accessToken)
  const replay = await payvora.orders.create({ quoteId: quote.id, idempotencyKey: 'ord-1' })
  assert.equal(replay.accessToken, undefined)
  assert.equal(replay.orderId, order.orderId)
  const pay = await payvora.orders.payCheckout({ orderId: order.orderId, accessToken: order.accessToken!, ...urls, idempotencyKey: 'pay-1' })
  await assert.rejects(() => payvora.orders.payMpp({ orderId: order.orderId, accessToken: order.accessToken! }), (error: PayvoraError) => error.code === 'CHANNEL_CONFLICT')
  await payvora.webhooks.handleEvent(stripe.completeCheckout(pay.sessionId))
  await payvora.webhooks.handleEvent(stripe.completeCheckout(pay.sessionId))
  const got = await payvora.orders.get({ orderId: order.orderId, accessToken: order.accessToken! })
  assert.equal(got.paymentStatus, 'paid')
  assert.equal(got.fulfillmentStatus, 'succeeded')
  assert.deepEqual(got.result, { echo: 'hi' })
  await assert.rejects(() => payvora.orders.get({ orderId: order.orderId, accessToken: 'wrong' }), (error: PayvoraError) => error.code === 'ORDER_NOT_FOUND')

  const asyncQuote = await payvora.quotes.create({ serviceId: 'later', input: { prompt: 'job' } })
  const asyncOrder = await payvora.orders.create({ quoteId: asyncQuote.id, idempotencyKey: 'ord-async' })
  const asyncPay = await payvora.orders.payCheckout({ orderId: asyncOrder.orderId, accessToken: asyncOrder.accessToken!, ...urls, idempotencyKey: 'pay-async' })
  await payvora.webhooks.handleEvent(stripe.completeCheckout(asyncPay.sessionId))
  assert.equal((await payvora.orders.get({ orderId: asyncOrder.orderId, accessToken: asyncOrder.accessToken! })).fulfillmentStatus, 'queued')
  await payvora.fulfillment.runOnce()
  assert.equal((await payvora.orders.get({ orderId: asyncOrder.orderId, accessToken: asyncOrder.accessToken! })).fulfillmentStatus, 'succeeded')

  const handler = createPayvoraHandler({ payvora, authenticate: async () => ({ accountId: 'ws_http', isOwner: true }) })
  const buyer = createBuyer({
    baseUrl: 'http://merchant.test',
    fetchImpl: async (input, init) => handler(new Request(input, init)),
  })
  const services = await buyer.listServices()
  assert.equal(services.status, 200)
  assert.equal(services.body.length, 2)
  const capabilities = await buyer.paymentCapabilities()
  assert.equal(capabilities.body.channels.find((channel: { id: string }) => channel.id === 'mpp').enabledLive, false)
  await payvora.close()
})

test('SPT and MPP charge once', async () => {
  const { payvora, stripe } = await createTestPayvora()
  await payvora.registerService({
    id: 'doc',
    version: '1.0',
    description: 'Document',
    inputSchema: { type: 'object', required: ['name'], properties: { name: { type: 'string' } }, additionalProperties: false },
    pricing: { type: 'fixed', amountMinor: 500, currency: 'usd' },
    fulfillment: { mode: 'sync', handler: async () => ({ ok: true }) },
  })
  const quote = await payvora.quotes.create({ serviceId: 'doc', input: { name: 'a' } })
  const order = await payvora.orders.create({ quoteId: quote.id, idempotencyKey: 'spt-order' })
  const token = stripe.grantSpt({ amountCap: 500, currency: 'usd', profileId: 'profile_test' })
  const paid = await payvora.orders.paySpt({ orderId: order.orderId, accessToken: order.accessToken!, sharedPaymentToken: token, idempotencyKey: 'spt-1' })
  assert.equal(paid.paymentStatus, 'paid')
  assert.equal(stripe.paymentIntents.size, 1)

  const quote2 = await payvora.quotes.create({ serviceId: 'doc', input: { name: 'b' } })
  const order2 = await payvora.orders.create({ quoteId: quote2.id, idempotencyKey: 'mpp-order' })
  const challenge = await payvora.orders.payMpp({ orderId: order2.orderId, accessToken: order2.accessToken! })
  assert.equal(challenge.status, 402)
  const credential = stripe.issueMppCredential(challenge.challengeId!, challenge.amountMinor!, challenge.currency!, 'profile_test')
  const done = await payvora.orders.payMpp({ orderId: order2.orderId, accessToken: order2.accessToken!, paymentCredential: credential, challengeId: challenge.challengeId })
  const again = await payvora.orders.payMpp({ orderId: order2.orderId, accessToken: order2.accessToken!, paymentCredential: credential, challengeId: challenge.challengeId })
  assert.equal(done.status, 200)
  assert.equal(again.status, 200)
  assert.equal([...stripe.paymentIntents.values()].filter((intent) => intent.metadata.orderId === order2.orderId).length, 1)

  const stale = new Date(Date.now() - 20 * 60 * 1000).toISOString()
  const quote3 = await payvora.quotes.create({ serviceId: 'doc', input: { name: 'c' } })
  const order3 = await payvora.orders.create({ quoteId: quote3.id, idempotencyKey: 'stale-order' })
  await payvora.orders.payCheckout({ orderId: order3.orderId, accessToken: order3.accessToken!, ...urls, idempotencyKey: 'stale-pay' })
  const attempts = await payvora.store.listAttempts(order3.orderId)
  await payvora.store.db.run('UPDATE payvora_payment_attempts SET updated_at=? WHERE id=?', [stale, attempts[0].id])
  const report = await payvora.reconcile({ dryRun: true })
  assert.ok(report.findings.some((finding) => finding.code === 'STALE_ATTEMPT'))
  await payvora.close()
})

test('http owner routes, bad webhook, live gate, manifest, cli, mcp', async () => {
  const { payvora, stripe, plan } = await starterFixture()
  const handler = createPayvoraHandler({ payvora, authenticate: async () => ({ accountId: 'ws_http', isOwner: true }) })
  const response = await handler(new Request('http://merchant.test/v1/plans'))
  assert.equal(response.status, 200)
  const checkout = await handler(new Request('http://merchant.test/v1/checkout/subscription', { method: 'POST', body: JSON.stringify({ planId: plan.id, billingInterval: 'month', ...urls }) }))
  assert.equal(checkout.status, 201)
  const bad = await handler(new Request('http://merchant.test/internal/webhooks/stripe', { method: 'POST', headers: { 'stripe-signature': 't=1,v1=deadbeef' }, body: '{}' }))
  assert.equal(bad.status, 400)

  const mcp = createMcpServer(payvora)
  const tools = (await mcp.handle({ id: 1, method: 'tools/list' })) as { result?: { tools?: Array<{ name: string }> } }
  assert.ok(tools.result?.tools?.some((tool) => tool.name === 'list_services'))
  const listed = (await mcp.handle({ id: 2, method: 'tools/call', params: { name: 'get_payment_options', arguments: {} } })) as {
    result?: { content?: Array<{ text?: string }> }
  }
  assert.match(listed.result?.content?.[0]?.text ?? '', /checkout/)

  const live = createPayvora({ storage: { databaseUrl: 'sqlite::memory:' }, autoMigrate: true, stripe: { mode: 'live', secretKey: 'sk_live_example', webhookSecret: 'whsec_example', channels: ['checkout'] } })
  await live.migrate()
  const livePlan = await live.catalog.upsertPlan({ slug: 'live', name: 'Live', creditsPerPeriod: 10, fullMonthlyListAmountCents: 100, discountedMonthlyAmountCents: 100, annualDisplayMonthlyAmountCents: 80 })
  await assert.rejects(() => live.catalog.syncPlan(livePlan.id), (error: PayvoraError) => error.code === 'LIVE_MODE_NOT_AUTHORIZED')
  await live.close()

  const calls: string[] = []
  const real = new RealStripe({
    secretKey: 'sk_test_example',
    fetchImpl: async (input, init) => {
      calls.push(String(input))
      assert.equal(init?.method, 'POST')
      return new Response(JSON.stringify({ id: 'prod_123' }), { status: 200, headers: { 'content-type': 'application/json' } })
    },
  })
  assert.equal((await real.ensureProduct({ name: 'Plan' })).id, 'prod_123')
  assert.ok(calls[0]?.includes('/v1/products'))

  const manifest = readManifest()
  const docsManifest = JSON.parse(readFileSync(new URL('../../../docs/agents/capabilities.json', import.meta.url), 'utf8'))
  assert.deepEqual(manifest, docsManifest)
  assert.equal(manifest.hostedControlPlane, 'unsupported')
  const info = await infoCommand()
  assert.equal(info.needsAccount, false)

  const dir = mkdtempSync(path.join(tmpdir(), 'payvora-'))
  const databaseUrl = `sqlite:${dir}/payvora.sqlite`
  const env = { ...process.env, PAYVORA_DATABASE_URL: databaseUrl, PAYVORA_STRIPE_MODE: 'fake', PAYVORA_STRIPE_WEBHOOK_SECRET: 'whsec_test' }
  const before = await doctorCommand(env)
  assert.equal(before.ok, false)
  await migrateCommand(env)
  const after = await doctorCommand(env)
  assert.equal(after.ok, true)
  const planInit = await initCommand({ cwd: dir, dryRun: true })
  assert.equal(planInit.dryRun, true)
  const reconciled = await reconcileCommand(env)
  assert.equal(reconciled.dryRun, true)
  assert.equal((await migrateStatusCommand(env)).migrated, true)
  assert.equal(stripe.sessions.size > 0, true)

  assert.equal(toPg('SELECT * FROM payvora_plans WHERE id=? AND slug=?'), 'SELECT * FROM payvora_plans WHERE id=$1 AND slug=$2')
  const defined = defineService({
    id: 'defined',
    version: '1.0',
    description: 'Defined',
    inputSchema: { type: 'object', additionalProperties: false },
    pricing: { type: 'fixed', amountMinor: 100, currency: 'usd' },
    fulfillment: { mode: 'sync', handler: async () => ({ ok: true }) },
  })
  assert.equal(defined.id, 'defined')
  assert.throws(
    () =>
      defineService({
        id: '',
        version: '1',
        description: 'x',
        inputSchema: {},
        pricing: { type: 'fixed', amountMinor: 1, currency: 'usd' },
        fulfillment: { mode: 'sync', handler: async () => ({}) },
      }),
    (error: unknown) => error instanceof PayvoraError && error.code === 'INVALID_INPUT',
  )

  const unmigrated = createPayvora({ storage: { databaseUrl: `sqlite:${dir}/fresh.sqlite` }, stripe: { mode: 'fake', channels: ['checkout'] } })
  await unmigrated.readyPromise()
  await assert.rejects(() => unmigrated.catalog.listPlans(), (error: PayvoraError) => error.code === 'MIGRATION_REQUIRED')
  await unmigrated.close()

  const previous = process.env.PAYVORA_DATABASE_URL
  process.env.PAYVORA_DATABASE_URL = databaseUrl
  process.env.PAYVORA_STRIPE_MODE = 'fake'
  process.env.PAYVORA_STRIPE_WEBHOOK_SECRET = 'whsec_test'
  assert.equal(await cliMain(['node', 'payvora', 'info', '--json']), 0)
  assert.equal(await cliMain(['node', 'payvora', 'migrate', 'status', '--json']), 0)
  if (previous === undefined) delete process.env.PAYVORA_DATABASE_URL
  else process.env.PAYVORA_DATABASE_URL = previous

  await payvora.close()
})
