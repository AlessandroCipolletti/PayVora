// Feature coverage: planCatalog oneTimePrices creditPackages stripeSyncFake subscriptionCheckout creditDebit autoTopUp creditRefund webhookReplay discountCodes billingPortal subscriptionUpgrade scheduledDowngrade stripeSubscriptionSchedules discountAdminHttp adminAuditApi guestQuoteOrder checkoutFulfillment asyncFulfillment staleCheckoutRetry sptPayment mppChallenge channelConflictRecovery doctor migrate migrateStatus defineService cliEntrypoint reconcileDryRun reconcileApply mcpReadTools buyerClient buyerCli mcpStdio inspect initApply configValidate testScenario recipesCi openapiRoutes paymentIntentWebhook processingRecovery sptVerifyMocked creditRowLock jobLease disputeWebhook paymentLogJoinKeys guestOneTimeCatalog accountPackSpt accountSubscriptionSpt guestCancel orderReceipt multiCurrencyCatalog catalogSyncAll catalogAdminHttp starterCatalogSeed amountCappedRefund adminRefund workerRun adoptionExports hostRecipes
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { RealStripe, STRIPE_API_VERSION } from '../dist/stripe/real.js'
import { createPayvoraHandler } from '../dist/http/index.js'
import { createBuyer } from '../dist/buyer/index.js'
import { createMcpServer } from '../dist/mcp/index.js'
import { readManifest } from '../dist/manifest/index.js'
import { createTestPayvora, signStripeHeader } from '../dist/testing/index.js'
import { buyCommand, catalogCommand, configValidateCommand, discoveryExportCommand, doctorCommand, docsCommand, infoCommand, initCommand, inspectCommand, migrateCommand, migratePlanCommand, migrateStatusCommand, reconcileCommand, scenarioCommand, workerCommand } from '../dist/cli/commands.js'
import { SCENARIOS } from '../dist/cli/scenarios.js'
import { main as cliMain } from '../dist/cli/main.js'
import { HTTP_ROUTES, createPayvora, defineService, getDiagnostics, inspectProject, planIntegration, seedStarterCatalog, validateIntegration } from '../dist/server/index.js'
import { isMysqlUrl, mysqlConnectionUrl, toPg } from '../dist/storage/driver.js'
import { FEATURE_IDS } from '../dist/features/registry.js'
import { schemaSql } from '../dist/storage/schema.js'
import { PayvoraError } from '../dist/errors.js'
import { withIsolatedDatabase } from './external-db.js'
import { repoRoot } from './repo-root.js'

const urls = { successUrl: 'https://app.test/success', cancelUrl: 'https://app.test/cancel' }

async function starterFixture() {
  const ctx = await createTestPayvora()
  const plan = await ctx.payvora.catalog.upsertPlan({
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

  const pro = await payvora.catalog.upsertPlan({ slug: 'pro', name: 'Pro', creditsPerPeriod: 5000, displayOrder: 5, fullMonthlyListAmountCents: 9900, discountedMonthlyAmountCents: 9900, annualDisplayMonthlyAmountCents: 7900 })
  await payvora.catalog.syncPlan(pro.id)
  const upgraded = await payvora.subscriptions.change({ accountId: 'ws_2', planId: pro.id, billingInterval: 'month', intent: 'upgrade' })
  assert.equal(upgraded.kind, 'applied')
  assert.equal((await payvora.accounts.get('ws_2'))?.planId, pro.id)
  assert.equal((await payvora.accounts.get('ws_2'))?.creditsBalance, 6125)

  await assert.rejects(
    () => payvora.subscriptions.change({ accountId: 'ws_2', planId: plan.id, billingInterval: 'month', intent: 'upgrade' }),
    (error: PayvoraError) => error.code === 'INVALID_SUBSCRIPTION_CHANGE',
  )
  const scheduled = await payvora.subscriptions.change({ accountId: 'ws_2', planId: plan.id, billingInterval: 'month', intent: 'downgrade' })
  assert.equal(scheduled.account?.pendingDowngradePlanId, plan.id)
  assert.equal(scheduled.account?.pendingDowngradePlanName, 'Starter')
  assert.equal(stripe.schedules.size, 1)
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
  assert.ok(payments.items.length >= 2)
  await payvora.close()
})

test('discount codes are single use and sync to Stripe', async () => {
  const { payvora, stripe, plan } = await starterFixture()
  const discount = await payvora.discounts.upsert({ code: 'SAVE100', kind: 'percent', percentOff: 100, usageMode: 'single_global' })
  if (!discount) throw new Error('missing discount')
  await payvora.discounts.sync(discount.id)
  const session = await payvora.checkout.createSubscription({ accountId: 'ws_d', planId: plan.id, billingInterval: 'month', userId: 'user_d', promotionCode: 'SAVE100', ...urls })
  const completed = stripe.completeCheckout(session.id)
  assert.equal(stripe.sessions.get(session.id)?.paymentMethodCollection, 'always')
  await payvora.webhooks.handleEvent(completed)
  await payvora.webhooks.handleEvent({ ...completed, id: `${completed.id}_replay` })
  assert.equal((await payvora.accounts.get('ws_d'))?.creditsBalance, 1000)
  assert.equal((await payvora.discounts.listRedemptions(discount.id)).items.length, 1)
  const paid = (await payvora.admin.listPayments('ws_d')).items[0]
  assert.equal(paid?.metadata?.promotionCode, 'SAVE100')
  await assert.rejects(() => payvora.discounts.validate({ code: 'SAVE100', context: 'subscription', planId: plan.id, userId: 'other' }), (error: PayvoraError) => error.code === 'DISCOUNT_ALREADY_USED')
  await payvora.close()
})

test('phase 2 discounts, schedules, and admin http', async () => {
  const { payvora, stripe, plan } = await starterFixture()
  const pro = await payvora.catalog.upsertPlan({ slug: 'pro', name: 'Pro', creditsPerPeriod: 4000, displayOrder: 8, fullMonthlyListAmountCents: 8000, discountedMonthlyAmountCents: 8000, annualDisplayMonthlyAmountCents: 6000 })
  await payvora.catalog.syncPlan(pro.id)

  const fixed = await payvora.discounts.upsert({ code: 'FIVE', kind: 'fixed_amount', amountOffCents: 500, currency: 'usd', usageMode: 'once_per_user', appliesToSubscription: false, appliesToCreditPackage: true })
  if (!fixed) throw new Error('missing discount')
  await payvora.discounts.sync(fixed.id)
  await assert.rejects(() => payvora.discounts.validate({ code: 'FIVE', context: 'subscription', planId: plan.id }), (error: PayvoraError) => error.code === 'DISCOUNT_CODE_NOT_APPLICABLE')
  await assert.rejects(() => payvora.discounts.validate({ code: 'FIVE', context: 'credit_package' }), (error: PayvoraError) => error.code === 'INVALID_INPUT')
  const scoped = await payvora.discounts.validate({ code: 'FIVE', context: 'credit_package', userId: 'u1' })
  assert.equal(scoped.amountOffCents, 500)
  const pack = await payvora.catalog.upsertCreditPackage({ slug: 'pack-five', name: 'Pack', creditsAmount: 50, amountCents: 900 })
  await payvora.catalog.syncCreditPackage(pack.id)
  const sub = await payvora.checkout.createSubscription({ accountId: 'ws_once', planId: plan.id, billingInterval: 'month', userId: 'u1', ...urls })
  await payvora.webhooks.handleEvent(stripe.completeCheckout(sub.id))
  const packSession = await payvora.checkout.createCreditPackage({ accountId: 'ws_once', packageId: pack.id, promotionCode: 'FIVE', ...urls })
  await payvora.webhooks.handleEvent(stripe.completeCheckout(packSession.id))
  await assert.rejects(() => payvora.discounts.validate({ code: 'FIVE', context: 'credit_package', userId: 'u1' }), (error: PayvoraError) => error.code === 'DISCOUNT_ALREADY_USED')
  await payvora.discounts.validate({ code: 'FIVE', context: 'credit_package', userId: 'u2' })

  const expired = await payvora.discounts.upsert({ code: 'OLD', kind: 'percent', percentOff: 10, usageMode: 'single_global', expiresAt: '2000-01-01T00:00:00.000Z' })
  await assert.rejects(() => payvora.discounts.validate({ code: 'OLD', context: 'subscription', planId: plan.id }), (error: PayvoraError) => error.code === 'DISCOUNT_EXPIRED')
  const capped = await payvora.discounts.upsert({ code: 'ONCE', kind: 'percent', percentOff: 15, usageMode: 'single_global', maxRedemptions: 0 })
  await assert.rejects(() => payvora.discounts.validate({ code: 'ONCE', context: 'subscription', planId: plan.id }), (error: PayvoraError) => error.code === 'DISCOUNT_ALREADY_USED')
  const restricted = await payvora.discounts.upsert({ code: 'PROONLY', kind: 'percent', percentOff: 20, usageMode: 'single_global', restrictedPlanId: pro.id })
  if (!restricted) throw new Error('missing discount')
  await payvora.discounts.sync(restricted.id)
  await assert.rejects(() => payvora.discounts.validate({ code: 'PROONLY', context: 'subscription', planId: plan.id }), (error: PayvoraError) => error.code === 'DISCOUNT_CODE_NOT_APPLICABLE')
  await payvora.discounts.validate({ code: 'PROONLY', context: 'subscription', planId: pro.id })
  await payvora.discounts.deactivate(restricted.id)
  await assert.rejects(() => payvora.discounts.validate({ code: 'PROONLY', context: 'subscription', planId: pro.id }), (error: PayvoraError) => error.code === 'DISCOUNT_INACTIVE')
  const promoId = (await payvora.discounts.list()).find((item) => item.code === 'PROONLY')?.stripePromotionCodeId
  assert.equal(stripe.promotionCodes.get(promoId ?? '')?.active, false)

  const checkout = await payvora.subscriptions.change({ accountId: 'guest_ws', planId: plan.id, billingInterval: 'month', intent: 'upgrade', ...urls })
  assert.equal(checkout.kind, 'checkout')
  assert.ok(checkout.url.includes('checkout.stripe.test'))

  const session = await payvora.checkout.createSubscription({ accountId: 'ws_admin', planId: pro.id, billingInterval: 'month', userId: 'admin_user', ...urls })
  await payvora.webhooks.handleEvent(stripe.completeCheckout(session.id))
  const subId = (await payvora.accounts.get('ws_admin'))!.stripeSubscriptionId!
  const scheduled = await payvora.subscriptions.change({ accountId: 'ws_admin', planId: plan.id, billingInterval: 'month', intent: 'downgrade' })
  assert.equal(scheduled.kind, 'scheduled')
  assert.equal((await payvora.accounts.get('ws_admin'))?.planId, pro.id)
  await payvora.subscriptions.cancelScheduledDowngrade('ws_admin')
  assert.equal((await payvora.accounts.get('ws_admin'))?.pendingDowngradePlanId, null)
  assert.equal([...stripe.schedules.values()].some((item) => item.status === 'released'), true)
  await assert.rejects(() => payvora.subscriptions.cancelScheduledDowngrade('ws_admin'), (error: PayvoraError) => error.code === 'NO_SCHEDULED_DOWNGRADE')

  await payvora.subscriptions.change({ accountId: 'ws_admin', planId: plan.id, billingInterval: 'month', intent: 'downgrade' })
  await payvora.webhooks.handleEvent(stripe.emitSubscriptionUpdated(subId, { current_period_end: 10 }))
  const reconciled = await payvora.reconcile({ dryRun: false })
  assert.ok(reconciled.appliedDowngrades.includes('ws_admin'))
  assert.equal((await payvora.accounts.get('ws_admin'))?.planId, plan.id)

  await payvora.webhooks.handleEvent({ id: 'evt_fail', type: 'invoice.payment_failed', data: { object: { id: 'in_fail', metadata: { accountId: 'ws_admin' } } } })
  const failedAudit = await payvora.admin.listAudit({ accountId: 'ws_admin', q: 'invoice_payment_failed' })
  assert.equal(failedAudit.items.length, 1)
  const granted = await payvora.admin.grantCredits({ accountId: 'ws_admin', amount: 25, reason: 'goodwill', idempotencyKey: 'grant-1' })
  assert.equal(granted.replayed, false)
  const audit = await payvora.admin.listAudit({ accountId: 'ws_admin', q: 'admin_credit_grant' })
  assert.equal(audit.items.length, 1)
  assert.ok((await payvora.admin.listAudit({ accountId: 'ws_admin', q: 'downgrade' })).items.length >= 1)
  const accounts = await payvora.admin.listAccounts({ q: 'ws_admin', limit: 1 })
  assert.equal(accounts.items[0]?.accountId, 'ws_admin')
  assert.equal(accounts.nextCursor, null)
  const pageOne = await payvora.admin.listAudit({ accountId: 'ws_admin', limit: 1 })
  assert.equal(pageOne.items.length, 1)
  assert.ok(pageOne.nextCursor)
  const pageTwo = await payvora.admin.listAudit({ accountId: 'ws_admin', limit: 1, cursor: pageOne.nextCursor! })
  assert.equal(pageTwo.items.length, 1)
  assert.notEqual(pageTwo.items[0]?.id, pageOne.items[0]?.id)
  const payments = await payvora.admin.listPayments({ accountId: 'ws_admin', limit: 1 })
  assert.ok(payments.items[0]?.accountId)
  assert.ok(payments.items[0]?.createdAt)

  const handler = createPayvoraHandler({
    payvora,
    authenticate: async (request) => (request.headers.get('x-admin') === '1' ? { isAdmin: true } : { accountId: 'ws_admin', isOwner: true }),
  })
  const denied = await handler(new Request('http://merchant.test/v1/admin/discounts'))
  assert.equal(denied.status, 403)
  const listed = await handler(new Request('http://merchant.test/v1/admin/discounts', { headers: { 'x-admin': '1' } }))
  assert.equal(listed.status, 200)
  const created = await handler(new Request('http://merchant.test/v1/admin/discounts', { method: 'POST', headers: { 'x-admin': '1' }, body: JSON.stringify({ code: 'HTTP10', kind: 'percent', percentOff: 10, usageMode: 'single_global' }) }))
  assert.equal(created.status, 201)
  const createdBody = await created.json()
  const synced = await handler(new Request(`http://merchant.test/v1/admin/discounts/${createdBody.id}/sync`, { method: 'POST', headers: { 'x-admin': '1' } }))
  assert.equal(synced.status, 200)
  const deactivated = await handler(new Request(`http://merchant.test/v1/admin/discounts/${createdBody.id}/deactivate`, { method: 'POST', headers: { 'x-admin': '1' } }))
  assert.equal(deactivated.status, 200)
  const redemptions = await handler(new Request(`http://merchant.test/v1/admin/discounts/${fixed.id}/redemptions`, { headers: { 'x-admin': '1' } }))
  assert.equal(redemptions.status, 200)
  const redemptionBody = await redemptions.json()
  assert.ok(redemptionBody.items[0]?.discountCodeId)
  const adminAccounts = await handler(new Request('http://merchant.test/v1/admin/accounts?q=ws_admin', { headers: { 'x-admin': '1' } }))
  assert.equal(adminAccounts.status, 200)
  const adminPayments = await handler(new Request('http://merchant.test/v1/admin/payments?accountId=ws_admin', { headers: { 'x-admin': '1' } }))
  assert.equal(adminPayments.status, 200)
  const adminAudit = await handler(new Request('http://merchant.test/v1/admin/audit?accountId=ws_admin&q=admin_credit_grant', { headers: { 'x-admin': '1' } }))
  assert.equal(adminAudit.status, 200)
  const grant = await handler(new Request('http://merchant.test/v1/admin/credits/grant', { method: 'POST', headers: { 'x-admin': '1' }, body: JSON.stringify({ accountId: 'ws_admin', amount: 5, reason: 'http', idempotencyKey: 'grant-http' }) }))
  assert.equal(grant.status, 200)
  const openapi = await handler(new Request('http://merchant.test/openapi.json'))
  const openapiBody = await openapi.json()
  assert.ok(openapiBody.paths['/v1/admin/discounts'].get)
  assert.ok(openapiBody.paths['/v1/admin/discounts'].post)
  assert.equal((await payvora.doctor()).checks.find((check) => check.id === 'migrations')?.detail, `features ${FEATURE_IDS.length + 1}/${FEATURE_IDS.length + 1}`)
  assert.equal((await payvora.doctor()).checks.find((check) => check.id === 'outbox')?.detail, 'pending 0, dead 0')
  const freshStatus = await migrateStatusCommand({ PAYVORA_DATABASE_URL: 'sqlite::memory:', PAYVORA_FEATURES: 'all', PAYVORA_STRIPE_MODE: 'fake', PAYVORA_STRIPE_WEBHOOK_SECRET: 'whsec_test' })
  assert.equal(freshStatus.migrated, false)
  assert.equal(freshStatus.pending.length, FEATURE_IDS.length + 1)
  void expired
  void capped
  await payvora.close()
})

test('guest quote, checkout fulfillment, conflict, and buyer', async () => {
  const { payvora, stripe } = await createTestPayvora()
  let echoes = 0
  await payvora.registerService({
    id: 'echo',
    version: '1.0',
    description: 'Echo a prompt',
    inputSchema: { type: 'object', required: ['prompt'], properties: { prompt: { type: 'string', maxLength: 100 } }, additionalProperties: false },
    pricing: { type: 'fixed', amountMinor: 500, currency: 'usd' },
    fulfillment: { mode: 'sync', handler: async (input) => { echoes += 1; return { echo: input.prompt } } },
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
  const payAgain = await payvora.orders.payCheckout({ orderId: order.orderId, accessToken: order.accessToken!, ...urls, idempotencyKey: 'pay-1-other' })
  assert.equal(payAgain.sessionId, pay.sessionId)
  assert.equal(payAgain.url, pay.url)
  assert.equal(pay.url, stripe.sessions.get(pay.sessionId)?.url)
  await assert.rejects(() => payvora.orders.payMpp({ orderId: order.orderId, accessToken: order.accessToken! }), (error: PayvoraError) => error.code === 'CHANNEL_CONFLICT')
  await payvora.webhooks.handleEvent(stripe.completeCheckout(pay.sessionId))
  await payvora.webhooks.handleEvent(stripe.completeCheckout(pay.sessionId))
  assert.equal(echoes, 1)
  const got = await payvora.orders.get({ orderId: order.orderId, accessToken: order.accessToken! })
  assert.equal(got.paymentStatus, 'paid')
  assert.equal(got.fulfillmentStatus, 'succeeded')
  assert.equal(got.orderStatus, 'fulfilled')
  assert.deepEqual(got.result, { echo: 'hi' })
  assert.equal((await payvora.store.listPendingOutbox()).length, 0)
  const ignored = await payvora.orders.payCheckout({ orderId: order.orderId, accessToken: order.accessToken!, ...urls, idempotencyKey: 'pay-after' })
  assert.equal(ignored.alreadyPaid, true)
  await assert.rejects(() => payvora.orders.get({ orderId: order.orderId, accessToken: 'wrong' }), (error: PayvoraError) => error.code === 'ORDER_NOT_FOUND')

  const asyncQuote = await payvora.quotes.create({ serviceId: 'later', input: { prompt: 'job' } })
  const asyncOrder = await payvora.orders.create({ quoteId: asyncQuote.id, idempotencyKey: 'ord-async' })
  const asyncPay = await payvora.orders.payCheckout({ orderId: asyncOrder.orderId, accessToken: asyncOrder.accessToken!, ...urls, idempotencyKey: 'pay-async' })
  await payvora.webhooks.handleEvent(stripe.completeCheckout(asyncPay.sessionId))
  const queued = await payvora.orders.get({ orderId: asyncOrder.orderId, accessToken: asyncOrder.accessToken! })
  assert.equal(queued.fulfillmentStatus, 'queued')
  assert.equal(queued.orderStatus, 'paid')
  await payvora.fulfillment.runOnce()
  const finished = await payvora.orders.get({ orderId: asyncOrder.orderId, accessToken: asyncOrder.accessToken! })
  assert.equal(finished.fulfillmentStatus, 'succeeded')
  assert.equal(finished.orderStatus, 'fulfilled')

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

test('guest quotes freeze, expire, and checkout can be replaced', async () => {
  let now = new Date('2026-06-01T00:00:00.000Z')
  const { payvora, stripe } = await createTestPayvora({ now: () => now })
  const originalCheckout = stripe.createCheckoutSession.bind(stripe)
  stripe.createCheckoutSession = async (input) => {
    const created = await originalCheckout(input)
    if (input.mode !== 'payment') return created
    const url = `https://checkout.stripe.com/c/pay/${created.id}`
    const session = stripe.sessions.get(created.id)
    if (session) session.url = url
    return { id: created.id, url }
  }
  let amount = 2500
  await payvora.registerService({
    id: 'metered',
    version: '1.0',
    description: 'Metered units',
    inputSchema: { type: 'object', required: ['units'], properties: { units: { type: 'integer' } }, additionalProperties: false },
    pricing: { type: 'dynamic', currency: 'usd', quote: async () => ({ amountMinor: amount }) },
    fulfillment: { mode: 'sync', handler: async (input) => ({ units: input.units }) },
  })
  await payvora.registerService({
    id: 'bad-quote',
    version: '1.0',
    description: 'Rejects quotes',
    inputSchema: { type: 'object', additionalProperties: true },
    pricing: { type: 'dynamic', currency: 'usd', quote: async () => { throw new Error('quote boom') } },
    fulfillment: { mode: 'sync', handler: async () => ({ ok: true }) },
  })
  await payvora.registerService({
    id: 'breaks',
    version: '1.0',
    description: 'Fails fulfillment',
    inputSchema: { type: 'object', additionalProperties: true },
    pricing: { type: 'fixed', amountMinor: 100, currency: 'usd' },
    fulfillment: { mode: 'sync', handler: async () => { throw new Error('nope') } },
  })
  let asyncCalls = 0
  await payvora.registerService({
    id: 'later',
    version: '1.0',
    description: 'Async work',
    inputSchema: { type: 'object', additionalProperties: true },
    pricing: { type: 'fixed', amountMinor: 100, currency: 'usd' },
    fulfillment: { mode: 'async', handler: async () => { asyncCalls += 1; return { ok: true } } },
  })

  const frozen = await payvora.quotes.create({ serviceId: 'metered', input: { units: 3 } })
  assert.equal(frozen.amountTotalMinor, 2500)
  amount = 9000
  const frozenOrder = await payvora.orders.create({ quoteId: frozen.id, idempotencyKey: 'frozen' })
  assert.equal(frozenOrder.totalMinor, 2500)
  await assert.rejects(() => payvora.quotes.create({ serviceId: 'bad-quote', input: {} }), (error: PayvoraError) => error instanceof PayvoraError && error.code === 'INVALID_INPUT')

  const consumedQuote = await payvora.quotes.create({ serviceId: 'metered', input: { units: 1 } })
  const otherQuote = await payvora.quotes.create({ serviceId: 'metered', input: { units: 2 } })
  const expiring = await payvora.quotes.create({ serviceId: 'metered', input: { units: 4 } })
  await payvora.orders.create({ quoteId: consumedQuote.id, idempotencyKey: 'consume-1' })
  await assert.rejects(() => payvora.orders.create({ quoteId: consumedQuote.id, idempotencyKey: 'consume-2' }), (error: PayvoraError) => error.code === 'QUOTE_CONSUMED')
  await assert.rejects(() => payvora.orders.create({ quoteId: otherQuote.id, idempotencyKey: 'frozen' }), (error: PayvoraError) => error.code === 'IDEMPOTENCY_CONFLICT')
  now = new Date(now.getTime() + 16 * 60 * 1000)
  await assert.rejects(() => payvora.orders.create({ quoteId: expiring.id, idempotencyKey: 'too-late' }), (error: PayvoraError) => error.code === 'QUOTE_EXPIRED')

  const handler = createPayvoraHandler({ payvora })
  const quoted = await handler(new Request('http://merchant.test/v1/quotes', { method: 'POST', body: JSON.stringify({ serviceId: 'metered', input: { units: 8 } }) }))
  assert.equal(quoted.status, 201)
  const quoteBody = await quoted.json()
  const created = await handler(new Request('http://merchant.test/v1/orders', { method: 'POST', headers: { 'idempotency-key': 'http-ord' }, body: JSON.stringify({ quoteId: quoteBody.id }) }))
  assert.equal(created.status, 201)
  const orderBody = await created.json()
  const replayed = await handler(new Request('http://merchant.test/v1/orders', { method: 'POST', headers: { 'idempotency-key': 'http-ord' }, body: JSON.stringify({ quoteId: quoteBody.id }) }))
  const replayedBody = await replayed.json()
  assert.equal(replayedBody.accessToken, undefined)
  const paid = await handler(new Request(`http://merchant.test/v1/orders/${orderBody.orderId}/pay/checkout`, { method: 'POST', headers: { authorization: `Bearer ${orderBody.accessToken}`, 'idempotency-key': 'http-pay' }, body: JSON.stringify(urls) }))
  assert.equal(paid.status, 201)
  const payBody = await paid.json()
  assert.equal(payBody.url, stripe.sessions.get(payBody.sessionId)?.url)
  const early = await handler(new Request(`http://merchant.test/v1/orders/${orderBody.orderId}/result`, { headers: { authorization: `Bearer ${orderBody.accessToken}` } }))
  assert.equal(early.status, 409)
  assert.equal((await early.json()).code, 'RESULT_NOT_READY')
  await payvora.webhooks.handleEvent(stripe.completeCheckout(payBody.sessionId))
  const result = await handler(new Request(`http://merchant.test/v1/orders/${orderBody.orderId}/result`, { headers: { authorization: `Bearer ${orderBody.accessToken}` } }))
  assert.equal(result.status, 200)
  assert.deepEqual((await result.json()).result, { units: 8 })
  const wrong = await handler(new Request(`http://merchant.test/v1/orders/${orderBody.orderId}`, { headers: { authorization: 'Bearer wrong' } }))
  assert.equal(wrong.status, 404)
  assert.equal((await wrong.json()).code, 'ORDER_NOT_FOUND')

  const failQuote = await payvora.quotes.create({ serviceId: 'breaks', input: {} })
  const failOrder = await payvora.orders.create({ quoteId: failQuote.id, idempotencyKey: 'fail-ord' })
  const failPay = await payvora.orders.payCheckout({ orderId: failOrder.orderId, accessToken: failOrder.accessToken!, ...urls, idempotencyKey: 'fail-pay' })
  await payvora.webhooks.handleEvent(stripe.completeCheckout(failPay.sessionId))
  const failed = await payvora.orders.get({ orderId: failOrder.orderId, accessToken: failOrder.accessToken! })
  assert.equal(failed.paymentStatus, 'paid')
  assert.equal(failed.fulfillmentStatus, 'failed')
  assert.equal(failed.orderStatus, 'failed')
  assert.equal(failed.result, null)
  const published = await payvora.store.db.get<{ kind: string; published_at: string | null; status: string }>('SELECT kind, published_at, status FROM payvora_outbox WHERE aggregate_id=? AND kind=?', [failOrder.orderId, 'order.paid'])
  assert.equal(published?.kind, 'order.paid')
  assert.equal(published?.status, 'published')
  assert.ok(published?.published_at)
  const hidden = await handler(new Request(`http://merchant.test/v1/orders/${failOrder.orderId}`, { headers: { authorization: `Bearer ${failOrder.accessToken}` } }))
  assert.equal((await hidden.json()).result, null)
  const hiddenResult = await handler(new Request(`http://merchant.test/v1/orders/${failOrder.orderId}/result`, { headers: { authorization: `Bearer ${failOrder.accessToken}` } }))
  assert.equal(hiddenResult.status, 409)

  const staleQuote = await payvora.quotes.create({ serviceId: 'metered', input: { units: 1 } })
  const staleOrder = await payvora.orders.create({ quoteId: staleQuote.id, idempotencyKey: 'stale-replace' })
  const stalePay = await payvora.orders.payCheckout({ orderId: staleOrder.orderId, accessToken: staleOrder.accessToken!, ...urls, idempotencyKey: 'stale-key' })
  const sameSession = await payvora.orders.payCheckout({ orderId: staleOrder.orderId, accessToken: staleOrder.accessToken!, ...urls, idempotencyKey: 'stale-key-2' })
  assert.equal(sameSession.sessionId, stalePay.sessionId)
  assert.equal(stalePay.url, `https://checkout.stripe.com/c/pay/${stalePay.sessionId}`)
  assert.equal(sameSession.url, stalePay.url)
  const staleAt = new Date(now.getTime() - 20 * 60 * 1000).toISOString()
  await payvora.store.db.run('UPDATE payvora_payment_attempts SET updated_at=? WHERE order_id=?', [staleAt, staleOrder.orderId])
  const dry = await payvora.reconcile({ dryRun: true })
  assert.ok(dry.findings.some((finding) => finding.code === 'STALE_ATTEMPT'))
  assert.equal(dry.expiredAttempts.length, 0)
  assert.equal(stripe.sessions.get(stalePay.sessionId)?.status, 'open')
  const applied = await payvora.reconcile({ dryRun: false })
  assert.ok(applied.expiredAttempts.length >= 1)
  assert.equal((await payvora.store.listAttempts(staleOrder.orderId))[0]?.state, 'expired')
  assert.equal(stripe.sessions.get(stalePay.sessionId)?.status, 'expired')
  assert.throws(() => stripe.completeCheckout(stalePay.sessionId))
  const stillSame = await payvora.orders.payCheckout({ orderId: staleOrder.orderId, accessToken: staleOrder.accessToken!, ...urls, idempotencyKey: 'stale-key' })
  assert.equal(stillSame.sessionId, stalePay.sessionId)
  const replaced = await payvora.orders.payCheckout({ orderId: staleOrder.orderId, accessToken: staleOrder.accessToken!, ...urls, idempotencyKey: 'stale-key-3' })
  assert.notEqual(replaced.sessionId, stalePay.sessionId)
  assert.equal(replaced.url, `https://checkout.stripe.com/c/pay/${replaced.sessionId}`)
  await payvora.webhooks.handleEvent(stripe.completeCheckout(replaced.sessionId))
  const replacedPaid = await payvora.orders.get({ orderId: staleOrder.orderId, accessToken: staleOrder.accessToken! })
  assert.equal(replacedPaid.paymentStatus, 'paid')
  assert.equal(replacedPaid.orderStatus, 'fulfilled')

  const waitingQuote = await payvora.quotes.create({ serviceId: 'later', input: {} })
  const waiting = await payvora.orders.create({ quoteId: waitingQuote.id, idempotencyKey: 'wait-ord' })
  await payvora.store.insertJob(waiting.orderId)
  assert.equal((await payvora.fulfillment.runOnce()).processed, false)
  assert.equal(asyncCalls, 0)
  const waitingPay = await payvora.orders.payCheckout({ orderId: waiting.orderId, accessToken: waiting.accessToken!, ...urls, idempotencyKey: 'wait-pay' })
  await payvora.webhooks.handleEvent(stripe.completeCheckout(waitingPay.sessionId))
  assert.equal((await payvora.fulfillment.runOnce()).status, 'succeeded')
  assert.equal(asyncCalls, 1)

  await payvora.store.insertJob('ord_claim_a')
  await payvora.store.insertJob('ord_claim_b')
  const claimed = await Promise.all([payvora.store.claimJob(), payvora.store.claimJob(), payvora.store.claimJob()])
  const ids = claimed.flatMap((job) => (job ? [job.id] : []))
  assert.equal(new Set(ids).size, 2)
  assert.equal(ids.length, 2)

  await payvora.close()

  const dir = mkdtempSync(path.join(tmpdir(), 'payvora-orders-'))
  const databaseUrl = `sqlite:${dir}/orders.sqlite`
  const primary = await createTestPayvora({ databaseUrl })
  await primary.payvora.registerService({
    id: 'later',
    version: '1.0',
    description: 'Async work',
    inputSchema: { type: 'object', additionalProperties: true },
    pricing: { type: 'fixed', amountMinor: 100, currency: 'usd' },
    fulfillment: { mode: 'async', handler: async () => ({ ok: true }) },
  })
  const missingQuote = await primary.payvora.quotes.create({ serviceId: 'later', input: {} })
  const missingOrder = await primary.payvora.orders.create({ quoteId: missingQuote.id, idempotencyKey: 'missing-handler' })
  const missingPay = await primary.payvora.orders.payCheckout({ orderId: missingOrder.orderId, accessToken: missingOrder.accessToken!, ...urls, idempotencyKey: 'missing-pay' })
  await primary.payvora.webhooks.handleEvent(primary.stripe.completeCheckout(missingPay.sessionId))
  await primary.payvora.close()
  const worker = await createTestPayvora({ databaseUrl })
  const missed = await worker.payvora.fulfillment.runOnce()
  assert.equal(missed.status, 'failed')
  const job = await worker.payvora.store.db.get<{ last_error: string }>('SELECT last_error FROM payvora_jobs WHERE order_id=?', [missingOrder.orderId])
  assert.equal(job?.last_error, 'HANDLER_NOT_REGISTERED')
  const missedOrder = await worker.payvora.store.getOrder(missingOrder.orderId)
  assert.equal(missedOrder?.fulfillmentStatus, 'failed')
  assert.equal(missedOrder?.result, null)
  await worker.payvora.close()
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
  if (challenge.status !== 402) throw new Error('expected challenge')
  const credential = stripe.issueMppCredential(challenge.challengeId, challenge.amountMinor, challenge.currency, 'profile_test')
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

test('SPT and MPP charge once across retries, conflicts, and HTTP', async () => {
  const { payvora, stripe } = await createTestPayvora()
  await payvora.registerService({
    id: 'doc',
    version: '1.0',
    description: 'Document',
    inputSchema: { type: 'object', required: ['name'], properties: { name: { type: 'string' } }, additionalProperties: false },
    pricing: { type: 'fixed', amountMinor: 500, currency: 'usd' },
    fulfillment: { mode: 'sync', handler: async () => ({ ok: true }) },
  })
  const orderFor = async (key: string, name: string) => {
    const quote = await payvora.quotes.create({ serviceId: 'doc', input: { name } })
    return payvora.orders.create({ quoteId: quote.id, idempotencyKey: key })
  }

  const missing = await orderFor('missing-token', 'missing')
  await assert.rejects(() => payvora.orders.paySpt({ orderId: missing.orderId, accessToken: missing.accessToken!, sharedPaymentToken: '', idempotencyKey: 'missing' }), (error: PayvoraError) => error.code === 'INVALID_INPUT')
  const small = await orderFor('small', 'small')
  await assert.rejects(() => payvora.orders.paySpt({ orderId: small.orderId, accessToken: small.accessToken!, sharedPaymentToken: stripe.grantSpt({ amountCap: 10, currency: 'usd', profileId: 'profile_test' }), idempotencyKey: 'small' }), (error: PayvoraError) => error.code === 'SPT_AMOUNT_EXCEEDED')
  assert.equal((await payvora.store.listAttempts(small.orderId))[0]?.state, 'failed')
  const recovered = await payvora.orders.payCheckout({ orderId: small.orderId, accessToken: small.accessToken!, ...urls, idempotencyKey: 'small-checkout' })
  assert.match(recovered.url ?? '', /checkout\.stripe\.test/)
  const wrongCurrency = await orderFor('currency', 'currency')
  await assert.rejects(() => payvora.orders.paySpt({ orderId: wrongCurrency.orderId, accessToken: wrongCurrency.accessToken!, sharedPaymentToken: stripe.grantSpt({ amountCap: 500, currency: 'eur', profileId: 'profile_test' }), idempotencyKey: 'currency' }), (error: PayvoraError) => error.code === 'TOKEN_INVALID')
  const expiredToken = await orderFor('expired-token', 'expired')
  await assert.rejects(() => payvora.orders.paySpt({ orderId: expiredToken.orderId, accessToken: expiredToken.accessToken!, sharedPaymentToken: stripe.grantSpt({ amountCap: 500, currency: 'usd', profileId: 'profile_test', expiresAt: new Date(Date.now() - 1000).toISOString() }), idempotencyKey: 'expired-token' }), (error: PayvoraError) => error.code === 'TOKEN_EXPIRED')

  const once = await orderFor('once', 'once')
  const token = stripe.grantSpt({ amountCap: 500, currency: 'usd', profileId: 'profile_test' })
  const first = await payvora.orders.paySpt({ orderId: once.orderId, accessToken: once.accessToken!, sharedPaymentToken: token, idempotencyKey: 'once-key' })
  const replay = await payvora.orders.paySpt({ orderId: once.orderId, accessToken: once.accessToken!, sharedPaymentToken: token, idempotencyKey: 'once-key' })
  assert.equal(first.paymentStatus, 'paid')
  assert.equal(replay.paymentStatus, 'paid')
  const reused = await orderFor('reused', 'reused')
  await assert.rejects(() => payvora.orders.paySpt({ orderId: reused.orderId, accessToken: reused.accessToken!, sharedPaymentToken: token, idempotencyKey: 'reused' }), (error: PayvoraError) => error.code === 'TOKEN_INVALID')

  const raced = await orderFor('raced', 'raced')
  const raceToken = stripe.grantSpt({ amountCap: 500, currency: 'usd', profileId: 'profile_test' })
  const [left, right] = await Promise.all([
    payvora.orders.paySpt({ orderId: raced.orderId, accessToken: raced.accessToken!, sharedPaymentToken: raceToken, idempotencyKey: 'race-a' }),
    payvora.orders.paySpt({ orderId: raced.orderId, accessToken: raced.accessToken!, sharedPaymentToken: raceToken, idempotencyKey: 'race-b' }),
  ])
  assert.equal(left.paymentStatus, 'paid')
  assert.equal(right.paymentStatus, 'paid')
  assert.equal([...stripe.paymentIntents.values()].filter((intent) => intent.metadata.orderId === raced.orderId).length, 1)

  const pendingOrder = await orderFor('pending', 'pending')
  const pendingToken = stripe.grantSpt({ amountCap: 500, currency: 'usd', profileId: 'profile_test' })
  stripe.armSptPending('pending-key')
  await assert.rejects(() => payvora.orders.paySpt({ orderId: pendingOrder.orderId, accessToken: pendingOrder.accessToken!, sharedPaymentToken: pendingToken, idempotencyKey: 'pending-key' }), (error: PayvoraError) => error.code === 'PAYMENT_PENDING')
  assert.equal((await payvora.store.listAttempts(pendingOrder.orderId))[0]?.state, 'processing')
  const pendingPaid = await payvora.orders.paySpt({ orderId: pendingOrder.orderId, accessToken: pendingOrder.accessToken!, sharedPaymentToken: pendingToken, idempotencyKey: 'pending-key' })
  assert.equal(pendingPaid.paymentStatus, 'paid')
  assert.equal([...stripe.paymentIntents.values()].filter((intent) => intent.metadata.orderId === pendingOrder.orderId).length, 1)

  const failedOrder = await orderFor('failed', 'failed')
  const failedToken = stripe.grantSpt({ amountCap: 500, currency: 'usd', profileId: 'profile_test' })
  stripe.armSptFailure('failed-key')
  await assert.rejects(() => payvora.orders.paySpt({ orderId: failedOrder.orderId, accessToken: failedOrder.accessToken!, sharedPaymentToken: failedToken, idempotencyKey: 'failed-key' }), (error: PayvoraError) => error.code === 'TOKEN_INVALID')
  assert.equal((await payvora.store.listAttempts(failedOrder.orderId))[0]?.state, 'failed')
  const failedRetry = await payvora.orders.paySpt({ orderId: failedOrder.orderId, accessToken: failedOrder.accessToken!, sharedPaymentToken: failedToken, idempotencyKey: 'failed-key-2' })
  assert.equal(failedRetry.paymentStatus, 'paid')

  const handler = createPayvoraHandler({ payvora })
  const httpOrder = await orderFor('http-mpp', 'http')
  const challenged = await handler(new Request(`http://merchant.test/v1/orders/${httpOrder.orderId}/pay/mpp`, { method: 'POST', headers: { authorization: `Bearer ${httpOrder.accessToken}` } }))
  assert.equal(challenged.status, 402)
  assert.match(challenged.headers.get('www-authenticate') ?? '', /Payment method="stripe"/)
  const challengeBody = await challenged.json()
  const credential = stripe.issueMppCredential(challengeBody.challengeId, challengeBody.amountMinor, challengeBody.currency, 'profile_test')
  const paidHttp = await handler(new Request(`http://merchant.test/v1/orders/${httpOrder.orderId}/pay/mpp`, { method: 'POST', headers: { authorization: `Payment ${credential}`, 'x-order-access-token': httpOrder.accessToken! }, body: JSON.stringify({ challengeId: challengeBody.challengeId }) }))
  assert.equal(paidHttp.status, 200)
  const replayHttp = await handler(new Request(`http://merchant.test/v1/orders/${httpOrder.orderId}/pay/mpp`, { method: 'POST', headers: { authorization: `Payment ${credential}`, 'x-order-access-token': httpOrder.accessToken! }, body: JSON.stringify({ challengeId: challengeBody.challengeId }) }))
  assert.equal(replayHttp.status, 200)
  assert.equal([...stripe.paymentIntents.values()].filter((intent) => intent.metadata.orderId === httpOrder.orderId).length, 1)
  await payvora.store.db.run('UPDATE payvora_challenges SET receipt_json=NULL WHERE order_id=?', [httpOrder.orderId])
  const healed = await payvora.orders.payMpp({ orderId: httpOrder.orderId, accessToken: httpOrder.accessToken!, challengeId: challengeBody.challengeId, paymentCredential: credential })
  assert.equal(healed.status, 200)
  if (healed.status !== 200) throw new Error('expected receipt')
  assert.equal(healed.receipt?.paymentIntentId, [...stripe.paymentIntents.values()].find((intent) => intent.metadata.orderId === httpOrder.orderId)?.id)
  assert.equal([...stripe.paymentIntents.values()].filter((intent) => intent.metadata.orderId === httpOrder.orderId).length, 1)
  await assert.rejects(() => payvora.orders.payMpp({ orderId: httpOrder.orderId, accessToken: httpOrder.accessToken!, challengeId: 'ch_missing', paymentCredential: credential }), (error: PayvoraError) => error.code === 'CHALLENGE_NOT_FOUND')
  const unknownChallenge = await orderFor('unknown-challenge', 'unknown')
  await assert.rejects(() => payvora.orders.payMpp({ orderId: unknownChallenge.orderId, accessToken: unknownChallenge.accessToken!, challengeId: 'ch_missing', paymentCredential: credential }), (error: PayvoraError) => error.code === 'CHALLENGE_NOT_FOUND')
  assert.equal((await payvora.store.listAttempts(unknownChallenge.orderId))[0]?.state, 'failed')
  const unknownCheckout = await payvora.orders.payCheckout({ orderId: unknownChallenge.orderId, accessToken: unknownChallenge.accessToken!, ...urls, idempotencyKey: 'unknown-checkout' })
  assert.match(unknownCheckout.url ?? '', /checkout\.stripe\.test/)
  const pendingHttp = await orderFor('pending-http', 'pending-http')
  const pendingHttpToken = stripe.grantSpt({ amountCap: 500, currency: 'usd', profileId: 'profile_test' })
  stripe.armSptPending('pending-http')
  const pendingResponse = await handler(new Request(`http://merchant.test/v1/orders/${pendingHttp.orderId}/pay/spt`, { method: 'POST', headers: { authorization: `Bearer ${pendingHttp.accessToken}`, 'idempotency-key': 'pending-http', 'content-type': 'application/json' }, body: JSON.stringify({ shared_payment_token: pendingHttpToken }) }))
  assert.equal(pendingResponse.status, 202)
  assert.equal((await pendingResponse.json()).code, 'PAYMENT_PENDING')

  const buyer = createBuyer({ baseUrl: 'http://merchant.test', fetchImpl: async (input, init) => handler(new Request(input, init)) })
  const buyerQuote = await buyer.quote({ serviceId: 'doc', input: { name: 'buyer' } })
  const buyerOrder = await buyer.createOrder(buyerQuote.body.id, 'buyer-order')
  const buyerSpt = await buyer.paySpt(buyerOrder.body.orderId, buyerOrder.body.accessToken, stripe.grantSpt({ amountCap: 500, currency: 'usd', profileId: 'profile_test' }), 'buyer-spt')
  assert.equal(buyerSpt.status, 200)
  assert.equal(buyerSpt.body.paymentStatus, 'paid')
  const buyerMppOrder = await buyer.createOrder((await buyer.quote({ serviceId: 'doc', input: { name: 'buyer-mpp' } })).body.id, 'buyer-mpp-order')
  const buyerChallenge = await buyer.payMpp(buyerMppOrder.body.orderId, buyerMppOrder.body.accessToken)
  assert.equal(buyerChallenge.status, 402)
  assert.match(buyerChallenge.headers.get('www-authenticate') ?? '', /challenge=/)
  const buyerCredential = stripe.issueMppCredential(buyerChallenge.body.challengeId, buyerChallenge.body.amountMinor, buyerChallenge.body.currency, 'profile_test')
  const buyerPaid = await buyer.payMpp(buyerMppOrder.body.orderId, buyerMppOrder.body.accessToken, { credential: buyerCredential, challengeId: buyerChallenge.body.challengeId })
  assert.equal(buyerPaid.status, 200)

  const mcp = createMcpServer(payvora)
  const tools = (await mcp.handle({ id: 1, method: 'tools/list' })) as {
    result?: { tools?: Array<{ name: string; inputSchema?: { properties?: Record<string, unknown> } }> }
  }
  assert.equal(tools.result?.tools?.some((tool) => tool.inputSchema?.properties?.sharedPaymentToken || tool.inputSchema?.properties?.paymentCredential), false)
  const checkoutTool = await mcp.handle({ id: 2, method: 'tools/call', params: { name: 'pay_order', arguments: { orderId: missing.orderId, accessToken: missing.accessToken, ...urls, idempotencyKey: 'mcp-pay' } } })
  assert.match(JSON.stringify(checkoutTool), /checkout\.stripe\.test/)

  await payvora.close()

  let now = new Date('2026-07-01T00:00:00.000Z')
  const clocked = await createTestPayvora({ now: () => now })
  await clocked.payvora.registerService({
    id: 'doc',
    version: '1.0',
    description: 'Document',
    inputSchema: { type: 'object', additionalProperties: true },
    pricing: { type: 'fixed', amountMinor: 500, currency: 'usd' },
    fulfillment: { mode: 'sync', handler: async () => ({ ok: true }) },
  })
  const expiringQuote = await clocked.payvora.quotes.create({ serviceId: 'doc', input: { name: 'expiring' } })
  const expiring = await clocked.payvora.orders.create({ quoteId: expiringQuote.id, idempotencyKey: 'expiring-order' })
  const [firstChallenge, secondChallenge] = await Promise.all([
    clocked.payvora.orders.payMpp({ orderId: expiring.orderId, accessToken: expiring.accessToken! }),
    clocked.payvora.orders.payMpp({ orderId: expiring.orderId, accessToken: expiring.accessToken! }),
  ])
  if (firstChallenge.status !== 402 || secondChallenge.status !== 402) throw new Error('expected challenge')
  assert.equal(firstChallenge.challengeId, secondChallenge.challengeId)
  now = new Date(now.getTime() + 11 * 60 * 1000)
  const reminted = await clocked.payvora.orders.payMpp({ orderId: expiring.orderId, accessToken: expiring.accessToken! })
  if (reminted.status !== 402) throw new Error('expected challenge')
  assert.notEqual(reminted.challengeId, firstChallenge.challengeId)
  const staleCredential = clocked.stripe.issueMppCredential(firstChallenge.challengeId, firstChallenge.amountMinor, firstChallenge.currency, 'profile_test')
  await assert.rejects(() => clocked.payvora.orders.payMpp({ orderId: expiring.orderId, accessToken: expiring.accessToken!, challengeId: firstChallenge.challengeId, paymentCredential: staleCredential }), (error: PayvoraError) => error.code === 'TOKEN_EXPIRED')
  const wrongAmount = clocked.stripe.issueMppCredential(reminted.challengeId, reminted.amountMinor + 1, reminted.currency, 'profile_test')
  await assert.rejects(() => clocked.payvora.orders.payMpp({ orderId: expiring.orderId, accessToken: expiring.accessToken!, challengeId: reminted.challengeId, paymentCredential: wrongAmount }), (error: PayvoraError) => error.code === 'SPT_AMOUNT_EXCEEDED')
  assert.equal((await clocked.payvora.store.listAttempts(expiring.orderId))[0]?.state, 'attempting')
  await assert.rejects(() => clocked.payvora.orders.payCheckout({ orderId: expiring.orderId, accessToken: expiring.accessToken!, ...urls, idempotencyKey: 'mpp-still-open' }), (error: PayvoraError) => error.code === 'CHANNEL_CONFLICT')
  const wrongChallenge = clocked.stripe.issueMppCredential('ch_other', reminted.amountMinor, reminted.currency, 'profile_test')
  await assert.rejects(() => clocked.payvora.orders.payMpp({ orderId: expiring.orderId, accessToken: expiring.accessToken!, challengeId: reminted.challengeId, paymentCredential: wrongChallenge }), (error: PayvoraError) => error.code === 'TOKEN_INVALID')
  const wrongProfile = clocked.stripe.issueMppCredential(reminted.challengeId, reminted.amountMinor, reminted.currency, 'other_profile')
  await assert.rejects(() => clocked.payvora.orders.payMpp({ orderId: expiring.orderId, accessToken: expiring.accessToken!, challengeId: reminted.challengeId, paymentCredential: wrongProfile }), (error: PayvoraError) => error.code === 'TOKEN_INVALID')
  const pendingCredential = clocked.stripe.issueMppCredential(reminted.challengeId, reminted.amountMinor, reminted.currency, 'profile_test')
  clocked.stripe.armSptPending(`mpp:${reminted.challengeId}`)
  await assert.rejects(() => clocked.payvora.orders.payMpp({ orderId: expiring.orderId, accessToken: expiring.accessToken!, challengeId: reminted.challengeId, paymentCredential: pendingCredential }), (error: PayvoraError) => error.code === 'PAYMENT_PENDING')
  const mppPaid = await clocked.payvora.orders.payMpp({ orderId: expiring.orderId, accessToken: expiring.accessToken!, challengeId: reminted.challengeId, paymentCredential: pendingCredential })
  assert.equal(mppPaid.status, 200)
  assert.equal([...clocked.stripe.paymentIntents.values()].filter((intent) => intent.metadata.orderId === expiring.orderId).length, 1)
  await clocked.payvora.close()

  const conflicted = await createTestPayvora()
  await conflicted.payvora.registerService({
    id: 'doc',
    version: '1.0',
    description: 'Document',
    inputSchema: { type: 'object', additionalProperties: true },
    pricing: { type: 'fixed', amountMinor: 500, currency: 'usd' },
    fulfillment: { mode: 'sync', handler: async () => ({ ok: true }) },
  })
  const conflictQuote = await conflicted.payvora.quotes.create({ serviceId: 'doc', input: { name: 'conflict' } })
  const conflictOrder = await conflicted.payvora.orders.create({ quoteId: conflictQuote.id, idempotencyKey: 'conflict-order' })
  await conflicted.payvora.orders.payCheckout({ orderId: conflictOrder.orderId, accessToken: conflictOrder.accessToken!, ...urls, idempotencyKey: 'conflict-pay' })
  const conflictToken = conflicted.stripe.grantSpt({ amountCap: 500, currency: 'usd', profileId: 'profile_test' })
  await assert.rejects(() => conflicted.payvora.orders.paySpt({ orderId: conflictOrder.orderId, accessToken: conflictOrder.accessToken!, sharedPaymentToken: conflictToken, idempotencyKey: 'conflict-spt' }), (error: PayvoraError) => error.code === 'CHANNEL_CONFLICT')
  await assert.rejects(() => conflicted.payvora.orders.payMpp({ orderId: conflictOrder.orderId, accessToken: conflictOrder.accessToken! }), (error: PayvoraError) => error.code === 'CHANNEL_CONFLICT')
  const staleAt = new Date(Date.now() - 20 * 60 * 1000).toISOString()
  await conflicted.payvora.store.db.run('UPDATE payvora_payment_attempts SET updated_at=? WHERE order_id=?', [staleAt, conflictOrder.orderId])
  const applied = await conflicted.payvora.reconcile({ dryRun: false })
  assert.ok(applied.expiredAttempts.length >= 1)
  const afterConflict = await conflicted.payvora.orders.paySpt({ orderId: conflictOrder.orderId, accessToken: conflictOrder.accessToken!, sharedPaymentToken: conflictToken, idempotencyKey: 'conflict-spt' })
  assert.equal(afterConflict.paymentStatus, 'paid')

  const processingQuote = await conflicted.payvora.quotes.create({ serviceId: 'doc', input: { name: 'processing' } })
  const processingOrder = await conflicted.payvora.orders.create({ quoteId: processingQuote.id, idempotencyKey: 'processing-order' })
  conflicted.stripe.armSptPending('processing-key')
  const processingToken = conflicted.stripe.grantSpt({ amountCap: 500, currency: 'usd', profileId: 'profile_test' })
  await assert.rejects(() => conflicted.payvora.orders.paySpt({ orderId: processingOrder.orderId, accessToken: processingOrder.accessToken!, sharedPaymentToken: processingToken, idempotencyKey: 'processing-key' }), (error: PayvoraError) => error.code === 'PAYMENT_PENDING')
  await conflicted.payvora.store.db.run('UPDATE payvora_payment_attempts SET updated_at=? WHERE order_id=?', [staleAt, processingOrder.orderId])
  const processingReport = await conflicted.payvora.reconcile({ dryRun: false })
  assert.ok(processingReport.findings.some((finding) => finding.code === 'STALE_ATTEMPT'))
  assert.equal(processingReport.expiredAttempts.includes((await conflicted.payvora.store.listAttempts(processingOrder.orderId))[0]?.id), false)
  assert.equal((await conflicted.payvora.store.listAttempts(processingOrder.orderId))[0]?.state, 'processing')
  await assert.rejects(() => conflicted.payvora.orders.payMpp({ orderId: processingOrder.orderId, accessToken: processingOrder.accessToken! }), (error: PayvoraError) => error.code === 'CHANNEL_CONFLICT')
  const processingAttempt = (await conflicted.payvora.store.listAttempts(processingOrder.orderId))[0]
  if (!processingAttempt?.paymentIntentId) throw new Error('missing processing intent')
  const processingIntent = conflicted.stripe.paymentIntents.get(processingAttempt.paymentIntentId)
  if (!processingIntent) throw new Error('missing processing intent')
  processingIntent.status = 'succeeded'
  const settledReport = await conflicted.payvora.reconcile({ dryRun: false })
  assert.equal(settledReport.recoveredAttempts.includes(processingAttempt.id), true)
  assert.equal((await conflicted.payvora.orders.get({ orderId: processingOrder.orderId, accessToken: processingOrder.accessToken! })).paymentStatus, 'paid')
  await conflicted.payvora.close()

  const checkoutOnly = await createTestPayvora({ channels: ['checkout'] })
  await checkoutOnly.payvora.registerService({
    id: 'doc',
    version: '1.0',
    description: 'Document',
    inputSchema: { type: 'object', additionalProperties: true },
    pricing: { type: 'fixed', amountMinor: 500, currency: 'usd' },
    fulfillment: { mode: 'sync', handler: async () => ({ ok: true }) },
  })
  const offQuote = await checkoutOnly.payvora.quotes.create({ serviceId: 'doc', input: { name: 'off' } })
  const offOrder = await checkoutOnly.payvora.orders.create({ quoteId: offQuote.id, idempotencyKey: 'off-order' })
  await assert.rejects(() => checkoutOnly.payvora.orders.paySpt({ orderId: offOrder.orderId, accessToken: offOrder.accessToken!, sharedPaymentToken: 'spt', idempotencyKey: 'off' }), (error: PayvoraError) => error.code === 'CHANNEL_UNAVAILABLE')
  await checkoutOnly.payvora.close()

  const bare = createPayvora({ storage: { databaseUrl: 'sqlite::memory:' }, features: 'all', featureEnv: null, autoMigrate: true, stripe: { mode: 'fake', channels: ['checkout', 'spt', 'mpp'] } })
  await bare.migrate()
  const bareCaps = bare.discovery.paymentCapabilities()
  assert.equal(bareCaps.channels.find((channel) => channel.id === 'spt')?.configured, true)
  assert.equal(bareCaps.channels.find((channel) => channel.id === 'mpp')?.configured, false)
  assert.equal(bareCaps.channels.every((channel) => channel.enabledLive === false), true)
  await bare.close()
  const live = createPayvora({ storage: { databaseUrl: 'sqlite::memory:' }, features: 'all', featureEnv: null, autoMigrate: true, liveAuthorized: true, stripe: { mode: 'live', secretKey: 'sk_live_example', webhookSecret: 'whsec_example', channels: ['spt', 'mpp'], businessProfileId: 'profile_live' } })
  await live.migrate()
  const liveCaps = live.discovery.paymentCapabilities()
  assert.equal(liveCaps.channels.find((channel) => channel.id === 'spt')?.enabledLive, true)
  assert.equal(liveCaps.channels.find((channel) => channel.id === 'mpp')?.enabledLive, true)
  await live.close()
  const liveNoProfile = createPayvora({ storage: { databaseUrl: 'sqlite::memory:' }, features: 'all', featureEnv: null, autoMigrate: true, liveAuthorized: true, stripe: { mode: 'live', secretKey: 'sk_live_example', webhookSecret: 'whsec_example', channels: ['spt', 'mpp'] } })
  await liveNoProfile.migrate()
  const noProfileCaps = liveNoProfile.discovery.paymentCapabilities()
  assert.equal(noProfileCaps.channels.find((channel) => channel.id === 'spt')?.enabledLive, true)
  assert.equal(noProfileCaps.channels.find((channel) => channel.id === 'mpp')?.configured, false)
  assert.equal(noProfileCaps.channels.find((channel) => channel.id === 'mpp')?.enabledLive, false)
  await liveNoProfile.close()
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

  const live = createPayvora({ storage: { databaseUrl: 'sqlite::memory:' }, features: 'all', featureEnv: null, autoMigrate: true, stripe: { mode: 'live', secretKey: 'sk_live_example', webhookSecret: 'whsec_example', channels: ['checkout'] } })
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
  const docsManifest = JSON.parse(readFileSync(path.join(repoRoot(import.meta.dirname), 'docs/agents/capabilities.json'), 'utf8'))
  assert.deepEqual(manifest, docsManifest)
  assert.equal(manifest.hostedControlPlane, 'unsupported')
  const info = await infoCommand()
  assert.equal(info.needsAccount, false)

  const dir = mkdtempSync(path.join(tmpdir(), 'payvora-'))
  const databaseUrl = `sqlite:${dir}/payvora.sqlite`
  const env = { ...process.env, PAYVORA_DATABASE_URL: databaseUrl, PAYVORA_FEATURES: 'all', PAYVORA_STRIPE_MODE: 'fake', PAYVORA_STRIPE_WEBHOOK_SECRET: 'whsec_test' }
  const before = await doctorCommand(env)
  assert.equal(before.ok, false)
  await migrateCommand(env)
  const after = await doctorCommand(env)
  assert.equal(after.ok, true)
  const planInit = await initCommand({ cwd: dir, dryRun: true, preset: 'saas' })
  assert.equal(planInit.dryRun, true)
  const reconciled = await reconcileCommand(env)
  assert.equal(reconciled.dryRun, true)
  assert.equal((await migrateStatusCommand(env)).migrated, true)
  assert.equal(stripe.sessions.size > 0, true)

  assert.equal(toPg('SELECT * FROM payvora_plans WHERE id=? AND slug=?'), 'SELECT * FROM payvora_plans WHERE id=$1 AND slug=$2')
  assert.equal(isMysqlUrl('mysql://user:pass@127.0.0.1:3306/payvora'), true)
  assert.equal(isMysqlUrl('mariadb://user:pass@127.0.0.1:3306/payvora'), true)
  assert.equal(mysqlConnectionUrl('mariadb://user:pass@127.0.0.1:3306/payvora'), 'mysql://user:pass@127.0.0.1:3306/payvora')
  const mysqlSchema = schemaSql('mysql')
  assert.match(mysqlSchema, /CREATE INDEX idx_payvora_ledger_account/)
  assert.doesNotMatch(mysqlSchema, /CREATE INDEX IF NOT EXISTS/)
  assert.match(mysqlSchema, /`interval` VARCHAR\(16\)/)
  assert.match(mysqlSchema, /DEFAULT \('usd'\)/)
  assert.match(schemaSql('postgres'), /"interval" TEXT NOT NULL/)
  if (process.env.PAYVORA_MYSQL_URL) {
    await withIsolatedDatabase(process.env.PAYVORA_MYSQL_URL, async (databaseUrl) => {
      const mysql = createPayvora({ storage: { databaseUrl }, features: 'all', featureEnv: null, stripe: { mode: 'fake', channels: ['checkout'] } })
      await mysql.migrate()
      const plan = await mysql.catalog.upsertPlan({
        slug: `mysql-${Date.now()}`,
        name: 'MySQL',
        creditsPerPeriod: 100,
        displayOrder: 1,
        fullMonthlyListAmountCents: 1000,
        discountedMonthlyAmountCents: 900,
        annualDisplayMonthlyAmountCents: 800,
      })
      assert.ok(plan.id)
      await mysql.close()
    })
  }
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

  const unmigrated = createPayvora({ storage: { databaseUrl: `sqlite:${dir}/fresh.sqlite` }, features: 'all', featureEnv: null, stripe: { mode: 'fake', channels: ['checkout'] } })
  await unmigrated.readyPromise()
  await assert.rejects(() => unmigrated.catalog.listPlans(), (error: PayvoraError) => error.code === 'MIGRATION_REQUIRED')
  await unmigrated.close()

  const previous = process.env.PAYVORA_DATABASE_URL
  const previousFeatures = process.env.PAYVORA_FEATURES
  process.env.PAYVORA_DATABASE_URL = databaseUrl
  process.env.PAYVORA_FEATURES = 'all'
  process.env.PAYVORA_STRIPE_MODE = 'fake'
  process.env.PAYVORA_STRIPE_WEBHOOK_SECRET = 'whsec_test'
  assert.equal(await cliMain(['node', 'payvora', 'info', '--json']), 0)
  assert.equal(await cliMain(['node', 'payvora', 'migrate', 'status', '--json']), 0)
  if (previous === undefined) delete process.env.PAYVORA_DATABASE_URL
  else process.env.PAYVORA_DATABASE_URL = previous
  if (previousFeatures === undefined) delete process.env.PAYVORA_FEATURES
  else process.env.PAYVORA_FEATURES = previousFeatures

  await payvora.close()
})

test('phase 5 agent surfaces', async () => {
  const root = repoRoot(import.meta.dirname)
  const fixture = mkdtempSync(path.join(tmpdir(), 'payvora-p5-'))
  writeFileSync(path.join(fixture, 'package.json'), JSON.stringify({ dependencies: { payvora: '0.1.0', filevora: '0.1.0', express: '4.0.0' } }))
  writeFileSync(path.join(fixture, 'pnpm-lock.yaml'), '')
  const inspected = await inspectCommand(fixture)
  assert.equal(inspected.framework, 'express')
  assert.equal(inspected.hasPayvora, true)
  assert.equal(inspected.hasFilevora, true)
  assert.equal(inspected.packageManager, 'pnpm')
  const dry = await initCommand({ cwd: fixture, dryRun: true, preset: 'saas' })
  assert.equal(dry.dryRun, true)
  const applied = await initCommand({ cwd: fixture, apply: true, preset: 'saas' })
  assert.equal(applied.dryRun, false)
  assert.ok(readFileSync(path.join(fixture, '.env.payvora.example'), 'utf8').includes('PAYVORA_DATABASE_URL'))
  assert.equal(readFileSync(path.join(fixture, '.env.payvora.example'), 'utf8').includes('FILEVORA_'), false)
  writeFileSync(path.join(fixture, 'payvora.host.example.ts'), 'keep')
  const skipped = await initCommand({ cwd: fixture, apply: true, preset: 'saas' })
  assert.equal(readFileSync(path.join(fixture, 'payvora.host.example.ts'), 'utf8'), 'keep')
  assert.equal('wrote' in skipped && skipped.wrote.includes('payvora.host.example.ts'), false)
  await initCommand({ cwd: fixture, apply: true, force: true, preset: 'saas' })
  assert.match(readFileSync(path.join(fixture, 'payvora.host.example.ts'), 'utf8'), /authenticate/)
  assert.match(readFileSync(path.join(fixture, 'payvora.host.example.ts'), 'utf8'), /expressMiddleware/)
  assert.match(readFileSync(path.join(fixture, 'payvora.host.example.ts'), 'utf8'), /export const middleware = expressMiddleware\(handler\)/)
  await initCommand({ cwd: fixture, apply: true, force: true, recipe: 'node', preset: 'saas' })
  assert.match(readFileSync(path.join(fixture, 'payvora.host.example.ts'), 'utf8'), /export const middleware = expressMiddleware\(handler\)/)
  await initCommand({ cwd: fixture, apply: true, force: true, recipe: 'nest', preset: 'saas' })
  assert.equal(readFileSync(path.join(fixture, 'payvora.host.example.ts'), 'utf8').includes('expressMiddleware'), false)
  writeFileSync(path.join(fixture, 'package.json'), JSON.stringify({ dependencies: { '@nestjs/common': '10.0.0', next: '15.0.0' } }))
  assert.equal((await inspectCommand(fixture)).framework, 'nest')
  assert.equal((await inspectProject(fixture)).framework, 'nest')
  const planned = await planIntegration({ cwd: fixture, recipe: 'next', preset: 'saas' })
  assert.equal(planned.dryRun, true)
  assert.equal(planned.recipe, 'next')
  await initCommand({ cwd: fixture, apply: true, force: true, recipe: 'next', preset: 'saas' })
  assert.match(readFileSync(path.join(fixture, 'payvora.host.example.ts'), 'utf8'), /App Router/)
  assert.match(readFileSync(path.join(fixture, 'payvora.host.example.ts'), 'utf8'), /seedStarterCatalog/)
  const workerDir = mkdtempSync(path.join(tmpdir(), 'payvora-worker-'))
  const workerEnv = { PAYVORA_DATABASE_URL: `sqlite:${workerDir}/payvora.sqlite`, PAYVORA_FEATURES: 'all', PAYVORA_STRIPE_MODE: 'fake', PAYVORA_STRIPE_WEBHOOK_SECRET: 'whsec_test' }
  await migrateCommand(workerEnv)
  assert.equal(validateIntegration(workerEnv).ok, true)
  assert.equal((await getDiagnostics(workerEnv)).ok, true)
  const refused = await workerCommand(workerEnv, { once: true })
  if (!('code' in refused)) throw new Error('worker claimed a job without handlers')
  assert.equal(refused.code, 'INVALID_INPUT')
  const { payvora: host, stripe: hostStripe } = await createTestPayvora({ databaseUrl: workerEnv.PAYVORA_DATABASE_URL })
  await host.registerService({
    id: 'later',
    version: '1.0',
    description: 'Async echo',
    inputSchema: { type: 'object', additionalProperties: true },
    pricing: { type: 'fixed', amountMinor: 700, currency: 'usd' },
    fulfillment: { mode: 'async', handler: async (input) => ({ later: input.prompt }) },
  })
  const workerQuote = await host.quotes.create({ serviceId: 'later', input: { prompt: 'job' } })
  const workerOrder = await host.orders.create({ quoteId: workerQuote.id, idempotencyKey: 'worker-order' })
  const workerPay = await host.orders.payCheckout({ orderId: workerOrder.orderId, accessToken: workerOrder.accessToken!, ...urls, idempotencyKey: 'worker-pay' })
  await host.webhooks.handleEvent(hostStripe.completeCheckout(workerPay.sessionId))
  assert.equal((await host.orders.get({ orderId: workerOrder.orderId, accessToken: workerOrder.accessToken! })).fulfillmentStatus, 'queued')
  await host.close()
  const registerPath = path.join(workerDir, 'register.mjs')
  writeFileSync(registerPath, `export default async function register(payvora) {
  await payvora.registerService({
    id: 'later',
    version: '1.0',
    description: 'Async echo',
    inputSchema: { type: 'object', additionalProperties: true },
    pricing: { type: 'fixed', amountMinor: 700, currency: 'usd' },
    fulfillment: { mode: 'async', handler: async (input) => ({ later: input.prompt }) },
  })
}
`)
  const ran = await workerCommand(workerEnv, { once: true, register: registerPath })
  if (!('status' in ran)) throw new Error('worker did not fulfill the queued order')
  assert.equal(ran.status, 'succeeded')
  const { payvora: after } = await createTestPayvora({ databaseUrl: workerEnv.PAYVORA_DATABASE_URL })
  const finished = await after.orders.get({ orderId: workerOrder.orderId, accessToken: workerOrder.accessToken! })
  assert.equal(finished.fulfillmentStatus, 'succeeded')
  assert.deepEqual(finished.result, { later: 'job' })
  await after.close()
  rmSync(workerDir, { recursive: true, force: true })
  rmSync(fixture, { recursive: true, force: true })

  const docs = docsCommand('buyer')
  if (!docs.ok) throw new Error('buyer docs missing')
  assert.match(docs.markdown ?? '', /payvora buy/)

  const missing = configValidateCommand({})
  assert.equal(missing.ok, false)
  const exportDir = mkdtempSync(path.join(tmpdir(), 'payvora-export-'))
  const exportEnv = { PAYVORA_DATABASE_URL: `sqlite:${exportDir}/payvora.sqlite`, PAYVORA_FEATURES: 'all', PAYVORA_STRIPE_MODE: 'fake', PAYVORA_STRIPE_SECRET_KEY: 'sk_test_hidden', PAYVORA_CHANNELS: 'checkout' }
  const valid = configValidateCommand(exportEnv)
  assert.equal(valid.ok, true)
  await migrateCommand(exportEnv)
  const exported = await discoveryExportCommand(exportEnv)
  assert.equal(JSON.stringify(exported).includes('sk_test_hidden'), false)
  const stripeConfig = exported.config.stripe as { hasSecretKey: boolean }
  assert.equal(stripeConfig.hasSecretKey, true)
  rmSync(exportDir, { recursive: true, force: true })

  const bare = createPayvora({ storage: { databaseUrl: 'sqlite::memory:' }, features: 'all', featureEnv: null, autoMigrate: true, stripe: { mode: 'fake', channels: ['checkout', 'mpp'] } })
  await bare.migrate()
  const report = await bare.doctor()
  assert.equal(report.checks.find((check) => check.id === 'business_profile')?.level, 'warn')
  await bare.close()

  for (const scenario of SCENARIOS) {
    const result = await scenarioCommand(scenario)
    assert.equal(result.ok, true)
  }
  assert.equal(await cliMain(['node', 'payvora', 'test', '--scenario', 'credit-debit']), 0)

  const databaseDir = mkdtempSync(path.join(tmpdir(), 'payvora-reconcile-'))
  const databaseUrl = `sqlite:${databaseDir}/payvora.sqlite`
  const stalePay = await createTestPayvora({ databaseUrl })
  await stalePay.payvora.registerService({
    id: 'doc',
    version: '1.0',
    description: 'Document',
    inputSchema: { type: 'object', additionalProperties: true },
    pricing: { type: 'fixed', amountMinor: 500, currency: 'usd' },
    fulfillment: { mode: 'sync', handler: async () => ({ ok: true }) },
  })
  const quote = await stalePay.payvora.quotes.create({ serviceId: 'doc', input: { name: 'stale' } })
  const order = await stalePay.payvora.orders.create({ quoteId: quote.id, idempotencyKey: 'reconcile-order' })
  await stalePay.payvora.orders.payCheckout({ orderId: order.orderId, accessToken: order.accessToken!, ...urls, idempotencyKey: 'reconcile-pay' })
  const staleAt = new Date(Date.now() - 20 * 60 * 1000).toISOString()
  await stalePay.payvora.store.db.run('UPDATE payvora_payment_attempts SET updated_at=? WHERE order_id=?', [staleAt, order.orderId])
  await stalePay.payvora.close()
  const appliedReconcile = await reconcileCommand({ ...process.env, PAYVORA_DATABASE_URL: databaseUrl, PAYVORA_FEATURES: 'all', PAYVORA_STRIPE_MODE: 'fake', PAYVORA_STRIPE_WEBHOOK_SECRET: 'whsec_test' }, { apply: true })
  assert.ok(appliedReconcile.expiredAttempts.length >= 1)
  rmSync(databaseDir, { recursive: true, force: true })

  const planDir = mkdtempSync(path.join(tmpdir(), 'payvora-plan-'))
  const planEnv = { PAYVORA_DATABASE_URL: `sqlite:${planDir}/payvora.sqlite`, PAYVORA_FEATURES: 'all', PAYVORA_STRIPE_MODE: 'fake', PAYVORA_STRIPE_WEBHOOK_SECRET: 'whsec_test' }
  const before = await migratePlanCommand(planEnv)
  assert.equal(before.applyNeeded, true)
  await migrateCommand(planEnv)
  const plan = await migratePlanCommand(planEnv)
  assert.equal(plan.applyNeeded, false)
  rmSync(planDir, { recursive: true, force: true })

  const { payvora: guest, stripe } = await createTestPayvora()
  await guest.registerService({
    id: 'doc',
    version: '1.0',
    description: 'Document',
    inputSchema: { type: 'object', additionalProperties: true },
    pricing: { type: 'fixed', amountMinor: 500, currency: 'usd' },
    fulfillment: { mode: 'sync', handler: async () => ({ ok: true }) },
  })
  const handler = createPayvoraHandler({ payvora: guest })
  const fetchImpl: typeof fetch = async (input, init) => handler(new Request(input, init))
  const buyer = createBuyer({ baseUrl: 'http://merchant.test', fetchImpl })
  const service = await buyer.getService('doc')
  assert.equal(service.status, 200)
  const buyQuote = await buyCommand({ action: 'quote', baseUrl: 'http://merchant.test', fetchImpl, serviceId: 'doc', input: { name: 'buy-cli' } })
  if (!('status' in buyQuote)) throw new Error('quote failed')
  assert.equal(buyQuote.status, 201)
  const buyOrder = await buyCommand({ action: 'order', baseUrl: 'http://merchant.test', fetchImpl, quoteId: buyQuote.body.id, idempotencyKey: 'buy-cli-order' })
  if (!('status' in buyOrder)) throw new Error('order failed')
  assert.equal(buyOrder.status, 201)
  const quoted = await buyer.quote({ serviceId: 'doc', input: { name: 'phase5' } })
  const created = await buyer.createOrder(quoted.body.id, 'phase5-order')
  const checkout = await buyCommand({ action: 'checkout', baseUrl: 'http://merchant.test', fetchImpl, orderId: created.body.orderId, accessToken: created.body.accessToken, idempotencyKey: 'phase5-pay' })
  if (!('status' in checkout)) throw new Error('checkout failed')
  assert.equal(checkout.status, 201)
  const token = stripe.grantSpt({ amountCap: 500, currency: 'usd', profileId: 'profile_test' })
  const quotedPaid = await buyer.quote({ serviceId: 'doc', input: { name: 'phase5-paid' } })
  const paidOrder = await buyer.createOrder(quotedPaid.body.id, 'phase5-paid-order')
  const spt = await buyer.paySpt(paidOrder.body.orderId, paidOrder.body.accessToken, token, 'phase5-spt')
  assert.equal(spt.status, 200)
  const result = await buyer.getResult(paidOrder.body.orderId, paidOrder.body.accessToken)
  assert.equal(result.status, 200)
  const refund = await buyer.requestRefund(paidOrder.body.orderId, paidOrder.body.accessToken, 'customer')
  assert.equal(refund.status, 202)
  assert.equal(await cliMain(['node', 'payvora', 'buy']), 1)

  const mcp = createMcpServer(guest)
  const tools = await mcp.handle({ id: 1, method: 'tools/list' })
  const toolText = JSON.stringify(tools)
  assert.equal(toolText.includes('sharedPaymentToken'), false)
  assert.equal(toolText.includes('paymentCredential'), false)
  const described = await mcp.handle({ id: 2, method: 'tools/call', params: { name: 'describe_service', arguments: { serviceId: 'doc' } } })
  assert.match(JSON.stringify(described), /Document/)
  const toolBody = (response: { result?: { content?: Array<{ text?: string }> } }) => JSON.parse(response.result?.content?.[0]?.text ?? '{}') as Record<string, any>
  const mcpQuote = toolBody(await mcp.handle({ id: 3, method: 'tools/call', params: { name: 'create_quote', arguments: { serviceId: 'doc', input: { name: 'mcp-flow' } } } }))
  const mcpOrder = toolBody(await mcp.handle({ id: 4, method: 'tools/call', params: { name: 'create_order', arguments: { quoteId: mcpQuote.id, idempotencyKey: 'mcp-flow-order' } } }))
  const mcpStatus = toolBody(await mcp.handle({ id: 5, method: 'tools/call', params: { name: 'get_order_status', arguments: { orderId: mcpOrder.orderId, accessToken: mcpOrder.accessToken } } }))
  assert.equal(mcpStatus.paymentStatus, 'unpaid')
  assert.equal(JSON.stringify(mcpStatus).includes('accessToken'), false)
  const early = await mcp.handle({ id: 6, method: 'tools/call', params: { name: 'get_result', arguments: { orderId: mcpOrder.orderId, accessToken: mcpOrder.accessToken } } })
  assert.match(JSON.stringify(early), /RESULT_NOT_READY/)
  const mcpPay = toolBody(await mcp.handle({ id: 7, method: 'tools/call', params: { name: 'pay_order', arguments: { orderId: mcpOrder.orderId, accessToken: mcpOrder.accessToken, successUrl: 'https://app.test/success', cancelUrl: 'https://app.test/cancel', idempotencyKey: 'mcp-flow-pay' } } }))
  assert.match(String(mcpPay.url), /checkout\.stripe\.test/)
  await guest.webhooks.handleEvent(stripe.completeCheckout(mcpPay.sessionId))
  const mcpResult = toolBody(await mcp.handle({ id: 8, method: 'tools/call', params: { name: 'get_result', arguments: { orderId: mcpOrder.orderId, accessToken: mcpOrder.accessToken } } }))
  assert.equal(mcpResult.result.ok, true)
  const openapi = guest.discovery.openapi() as { paths: Record<string, unknown> }
  for (const route of HTTP_ROUTES) assert.ok(openapi.paths[route.path], route.path)
  const staticSpec = JSON.parse(readFileSync(path.join(root, 'schemas/openapi.json'), 'utf8')) as { paths: Record<string, unknown> }
  for (const route of HTTP_ROUTES) assert.ok(staticSpec.paths[route.path], route.path)
  for (const file of ['diagnostics.schema.json', 'integration-plan.schema.json', 'cli-output.schema.json', 'service.schema.json']) {
    assert.equal(JSON.parse(readFileSync(path.join(root, 'schemas', file), 'utf8')).type, 'object')
  }
  await guest.close()

  const child = spawn(process.execPath, ['dist/cli/main.js', 'mcp'], {
    cwd: path.resolve(import.meta.dirname, '..'),
    env: { ...process.env, PAYVORA_DATABASE_URL: 'sqlite::memory:', PAYVORA_FEATURES: 'all', PAYVORA_STRIPE_MODE: 'fake', PAYVORA_STRIPE_WEBHOOK_SECRET: 'whsec_test' },
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize' })}\n`)
  child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`)
  child.stdin.end()
  let output = ''
  child.stdout.setEncoding('utf8')
  child.stdout.on('data', (chunk) => {
    output += chunk
  })
  const exitCode = await new Promise<number>((resolve) => child.on('close', (code) => resolve(code ?? 1)))
  assert.equal(exitCode, 0)
  assert.match(output, /pay_order/)
  assert.equal(output.includes('sharedPaymentToken'), false)

  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as { files?: string[]; dependencies?: Record<string, string>; optionalDependencies?: Record<string, string> }
  assert.equal(pkg.dependencies?.filevora, undefined)
  assert.equal(pkg.optionalDependencies?.filevora, undefined)
  for (const name of ['capabilities.json', 'payvora.integration.json', 'schemas']) assert.ok(pkg.files?.includes(name), name)
  assert.match(readFileSync(path.join(root, 'docs/agents/coexistence-filevora.md'), 'utf8'), /independent/)
  const caps = JSON.parse(readFileSync(path.join(root, 'docs/agents/capabilities.json'), 'utf8')) as { schemaVersion: number; name: string; package: string; hostedControlPlane: string; imports: string[]; cli: string[]; env: string[]; features: Record<string, string> }
  for (const key of ['schemaVersion', 'name', 'package', 'version', 'hostedControlPlane', 'imports', 'cli', 'env', 'features']) assert.ok(key in caps, key)
  assert.equal(caps.hostedControlPlane, 'unsupported')
  for (const value of Object.values(caps.features)) assert.ok(['tested', 'supported', 'unsupported'].includes(value), value)
  const integration = JSON.parse(readFileSync(path.join(root, 'payvora.integration.json'), 'utf8')) as { package: string; needs_account: boolean; recipes: Array<{ id: string; path: string; status: string }>; validation: { command: string } }
  assert.equal(integration.package, 'payvora')
  assert.equal(integration.needs_account, false)
  assert.equal(integration.validation.command, 'pnpm run recipes')
  for (const recipe of integration.recipes) assert.ok(recipe.id && recipe.path && recipe.status)
  assert.equal(caps.features.stripeTestModeSuite, 'tested')
  assert.deepEqual(JSON.parse(readFileSync(new URL('../payvora.integration.json', import.meta.url), 'utf8')), integration)
  for (const file of ['capabilities.schema.json', 'cli-output.schema.json', 'config.schema.json', 'diagnostics.schema.json', 'integration-plan.schema.json', 'integration.schema.json', 'openapi.json', 'service.schema.json']) {
    assert.equal(readFileSync(path.join(root, 'packages/payvora/schemas', file), 'utf8'), readFileSync(path.join(root, 'schemas', file), 'utf8'), file)
  }
  for (const doc of ['docs/quickstart.md', 'docs/concepts.md', 'docs/compatibility.md', 'docs/integration-decision-tree.md', 'docs/reference/sdk-api.md', 'docs/reference/rest-api.md', 'docs/reference/cli.md', 'docs/reference/errors.md', 'docs/reference/events.md', 'docs/reference/adapter-contracts.md', 'skills/payvora/SKILL.md', 'skills/payvora/references/guest-vs-account.md', 'skills/payvora/references/access-token.md', 'skills/payvora/references/multi-currency.md', 'skills/payvora/references/nest-next.md', 'skills/payvora/references/stop-conditions.md']) {
    assert.equal(existsSync(path.join(root, doc)), true, doc)
  }
  const configSchema = JSON.parse(readFileSync(path.join(root, 'schemas/config.schema.json'), 'utf8')) as { required: string[]; properties: { stripe: { properties: { mode: { enum: string[] }; channels: { items: { enum: string[] } } } } } }
  assert.ok(configSchema.required.includes('storage'))
  assert.deepEqual(configSchema.properties.stripe.properties.mode.enum, ['fake', 'test', 'live'])
  assert.deepEqual(configSchema.properties.stripe.properties.channels.items.enum, ['checkout', 'spt', 'mpp'])
  const recipes = spawnSync(process.execPath, ['scripts-dist/recipes.js'], { cwd: root, encoding: 'utf8' })
  assert.equal(recipes.status, 0, recipes.stderr || recipes.stdout)
})

test('reliability webhooks, spt verify, leases, and disputes', async () => {
  const { payvora, stripe } = await createTestPayvora()
  await payvora.registerService({
    id: 'doc',
    version: '1.0',
    description: 'Document',
    inputSchema: { type: 'object', additionalProperties: true },
    pricing: { type: 'fixed', amountMinor: 500, currency: 'usd' },
    fulfillment: { mode: 'sync', handler: async () => ({ ok: true }) },
  })
  const quote = await payvora.quotes.create({ serviceId: 'doc', input: { name: 'webhook' } })
  const order = await payvora.orders.create({ quoteId: quote.id, idempotencyKey: 'pi-webhook' })
  stripe.armSptPending('pi-webhook-key')
  const token = stripe.grantSpt({ amountCap: 500, currency: 'usd', profileId: 'profile_test' })
  await assert.rejects(() => payvora.orders.paySpt({ orderId: order.orderId, accessToken: order.accessToken!, sharedPaymentToken: token, idempotencyKey: 'pi-webhook-key' }), (error: PayvoraError) => error.code === 'PAYMENT_PENDING')
  const attempt = (await payvora.store.listAttempts(order.orderId))[0]
  await payvora.webhooks.handleEvent({ id: 'evt_pi_pending', type: 'payment_intent.processing', data: { object: { id: attempt.paymentIntentId, metadata: { orderId: order.orderId } } } })
  assert.equal((await payvora.store.listAttempts(order.orderId))[0]?.state, 'processing')
  await payvora.webhooks.handleEvent({ id: 'evt_pi_paid', type: 'payment_intent.succeeded', data: { object: { id: attempt.paymentIntentId, metadata: { orderId: order.orderId } } } })
  const paid = await payvora.orders.get({ orderId: order.orderId, accessToken: order.accessToken! })
  assert.equal(paid.paymentStatus, 'paid')
  assert.equal(paid.orderStatus, 'fulfilled')
  const replay = await payvora.webhooks.handleEvent({ id: 'evt_pi_paid', type: 'payment_intent.succeeded', data: { object: { id: attempt.paymentIntentId } } })
  assert.equal(replay.duplicate, true)
  await payvora.webhooks.handleEvent({ id: 'evt_pi_orphan', type: 'payment_intent.succeeded', data: { object: { id: 'pi_unknown' } } })
  const logged = await payvora.store.db.get<{ channel: string | null; type: string }>('SELECT channel, type FROM payvora_payment_logs WHERE order_id=?', [order.orderId])
  assert.equal(logged?.type, 'order_spt')
  assert.equal(logged?.channel, 'spt')

  const failedQuote = await payvora.quotes.create({ serviceId: 'doc', input: { name: 'failed-pi' } })
  const failedOrder = await payvora.orders.create({ quoteId: failedQuote.id, idempotencyKey: 'pi-failed' })
  stripe.armSptPending('pi-failed-key')
  const failedToken = stripe.grantSpt({ amountCap: 500, currency: 'usd', profileId: 'profile_test' })
  await assert.rejects(() => payvora.orders.paySpt({ orderId: failedOrder.orderId, accessToken: failedOrder.accessToken!, sharedPaymentToken: failedToken, idempotencyKey: 'pi-failed-key' }), (error: PayvoraError) => error.code === 'PAYMENT_PENDING')
  const failedAttempt = (await payvora.store.listAttempts(failedOrder.orderId))[0]
  await payvora.webhooks.handleEvent({ id: 'evt_pi_failed', type: 'payment_intent.payment_failed', data: { object: { id: failedAttempt.paymentIntentId } } })
  assert.equal((await payvora.store.listAttempts(failedOrder.orderId))[0]?.state, 'failed')
  const cancelQuote = await payvora.quotes.create({ serviceId: 'doc', input: { name: 'cancel-pi' } })
  const cancelOrder = await payvora.orders.create({ quoteId: cancelQuote.id, idempotencyKey: 'pi-cancel' })
  stripe.armSptPending('pi-cancel-key')
  const cancelToken = stripe.grantSpt({ amountCap: 500, currency: 'usd', profileId: 'profile_test' })
  await assert.rejects(() => payvora.orders.paySpt({ orderId: cancelOrder.orderId, accessToken: cancelOrder.accessToken!, sharedPaymentToken: cancelToken, idempotencyKey: 'pi-cancel-key' }), (error: PayvoraError) => error.code === 'PAYMENT_PENDING')
  const cancelAttempt = (await payvora.store.listAttempts(cancelOrder.orderId))[0]
  await payvora.webhooks.handleEvent({ id: 'evt_pi_canceled', type: 'payment_intent.canceled', data: { object: { id: cancelAttempt.paymentIntentId } } })
  assert.equal((await payvora.store.listAttempts(cancelOrder.orderId))[0]?.state, 'canceled')
  const checkout = await payvora.orders.payCheckout({ orderId: failedOrder.orderId, accessToken: failedOrder.accessToken!, ...urls, idempotencyKey: 'after-fail' })
  assert.ok(checkout.sessionId)

  await payvora.webhooks.handleEvent({
    id: 'evt_dispute',
    type: 'charge.dispute.created',
    data: { object: { id: 'dp_1', payment_intent: attempt.paymentIntentId, status: 'needs_response' } },
  })
  await assert.rejects(() => payvora.orders.requestRefund({ orderId: order.orderId, accessToken: order.accessToken!, reason: 'dispute' }), (error: PayvoraError) => error.code === 'DISPUTE_OPEN')

  await payvora.store.insertJob('ord_lease')
  const first = await payvora.store.claimJob(1_000)
  if (!first) throw new Error('missing job')
  await payvora.store.db.run('UPDATE payvora_jobs SET lease_until=? WHERE id=?', ['2000-01-01T00:00:00.000Z', first.id])
  const second = await payvora.store.claimJob()
  if (!second) throw new Error('missing job')
  assert.equal(second.id, first.id)
  assert.notEqual(second.attemptToken, first.attemptToken)
  assert.equal(await payvora.store.updateJob(first.id, 'succeeded', undefined, first.attemptToken), false)
  assert.equal(await payvora.store.updateJob(second.id, 'succeeded', undefined, second.attemptToken), true)

  const debited = await payvora.credits.tryDebit({ accountId: 'ws_lock', amount: 1, reason: 'lock', idempotencyKey: 'lock-missing' }).catch((error: PayvoraError) => error)
  assert.equal(debited instanceof PayvoraError && debited.code === 'ACCOUNT_NOT_FOUND', true)
  await payvora.credits.grant({ accountId: 'ws_lock', amount: 5, reason: 'seed', idempotencyKey: 'lock-seed' })
  await payvora.store.transaction(async () => {
    await payvora.store.lockAccount('ws_lock')
  })
  assert.equal((await payvora.accounts.get('ws_lock'))?.creditsBalance, 5)

  const calls: string[] = []
  const real = new RealStripe({
    secretKey: 'sk_test_example',
    fetchImpl: async (input, init) => {
      const url = String(input)
      const method = init?.method ?? 'GET'
      calls.push(`${method} ${url}`)
      assert.equal(new Headers(init?.headers).get('Stripe-Version'), STRIPE_API_VERSION)
      const token = url.split('/').pop()
      if (url.includes('/shared_payment/granted_tokens/')) {
        if (token === 'tok_low') return new Response(JSON.stringify({ usage_limits: { max_amount: 100, currency: 'usd' }, agent_details: { network_business_profile: 'profile_test' } }), { status: 200 })
        if (token === 'tok_used') return new Response(JSON.stringify({ usage_limits: { max_amount: 500, currency: 'usd' }, agent_details: { network_business_profile: 'profile_test' }, deactivated_reason: 'consumed' }), { status: 200 })
        if (token === 'tok_exp') return new Response(JSON.stringify({ usage_limits: { max_amount: 500, currency: 'usd', expires_at: 1 }, agent_details: { network_business_profile: 'profile_test' } }), { status: 200 })
        if (token === 'tok_ok') return new Response(JSON.stringify({ usage_limits: { max_amount: 500, currency: 'usd' }, agent_details: { network_business_profile: 'profile_test' } }), { status: 200 })
      }
      if (url.includes('/payment_intents')) return new Response(JSON.stringify({ id: 'pi_real', status: 'succeeded', amount: 500, currency: 'usd' }), { status: 200 })
      return new Response(JSON.stringify({ error: { message: 'missing' } }), { status: 404 })
    },
  })
  await assert.rejects(() => real.confirmSptPayment({ token: 'tok_low', amount: 500, currency: 'usd', idempotencyKey: 'low', metadata: {} }), (error: PayvoraError) => error.code === 'SPT_AMOUNT_EXCEEDED')
  assert.equal(calls.some((call) => call.startsWith('POST')), false)
  await assert.rejects(() => real.verifySpt('tok_used'), (error: PayvoraError) => error.code === 'TOKEN_INVALID')
  await assert.rejects(() => real.verifySpt('tok_exp'), (error: PayvoraError) => error.code === 'TOKEN_EXPIRED')
  const confirmed = await real.confirmSptPayment({ token: 'tok_ok', amount: 500, currency: 'usd', idempotencyKey: 'ok', metadata: { profileId: 'profile_test' } })
  assert.equal(confirmed.id, 'pi_real')
  assert.equal(confirmed.status, 'succeeded')
  assert.ok(calls.some((call) => call.startsWith('GET') && call.includes('/shared_payment/granted_tokens/tok_ok')))

  await payvora.close()
})

test('m2m catalog, multi-currency, and account purchases', async () => {
  const { payvora, stripe } = await createTestPayvora()
  const plan = await payvora.catalog.upsertPlan({
    slug: 'm2m',
    name: 'M2M',
    creditsPerPeriod: 1000,
    displayOrder: 1,
    fullMonthlyListAmountCents: 3900,
    discountedMonthlyAmountCents: 2900,
    annualDisplayMonthlyAmountCents: 1900,
    topUpPackCredits: 500,
    topUpPackAmountCents: 900,
  })
  await payvora.catalog.upsertPlanPrice({ planId: plan.id, currency: 'eur', interval: 'month', promotionalAmountCents: 2500, listAmountCents: 3500 })
  await payvora.catalog.upsertPlanPrice({ planId: plan.id, currency: 'eur', interval: 'year', promotionalAmountCents: 20000, listAmountCents: 30000 })
  await payvora.catalog.upsertPlanTopUp({ planId: plan.id, currency: 'eur', amountCents: 800, credits: 500 })
  const pack = await payvora.catalog.upsertCreditPackage({ slug: 'm2m-pack', name: 'M2M pack', creditsAmount: 100, amountCents: 500 })
  await payvora.catalog.upsertCreditPackagePrice({ packageId: pack.id, currency: 'eur', amountCents: 450 })
  const offer = await payvora.catalog.upsertOneTimePrice({ slug: 'm2m-export', name: 'M2M export', amountCents: 500, creditsGranted: 10 })
  await payvora.catalog.upsertOneTimeCurrency({ offerId: offer.id, currency: 'eur', amountCents: 450, creditsGranted: 10 })
  const synced = await payvora.catalog.syncAll()
  assert.equal(synced.plans.includes(plan.id), true)
  const prices = await payvora.catalog.listPlanPrices(plan.id)
  const usdMonth = prices.find((price) => price.currency === 'usd' && price.interval === 'month')
  const eurMonth = prices.find((price) => price.currency === 'eur' && price.interval === 'month')
  assert.ok(usdMonth?.stripePriceId)
  assert.ok(eurMonth?.stripePriceId)
  assert.notEqual(usdMonth?.stripePriceId, eurMonth?.stripePriceId)
  const listed = await payvora.catalog.listPublicPlans()
  assert.ok(listed[0]?.currencies.includes('eur'))
  await assert.rejects(() => payvora.checkout.createSubscription({ accountId: 'ws_gbp', planId: plan.id, billingInterval: 'month', currency: 'gbp', ...urls }), (error: PayvoraError) => error.code === 'CURRENCY_NOT_AVAILABLE')

  const eurSession = await payvora.checkout.createSubscription({ accountId: 'ws_eur', planId: plan.id, billingInterval: 'month', currency: 'eur', ...urls })
  await payvora.webhooks.handleEvent(stripe.completeCheckout(eurSession.id))
  assert.equal((await payvora.accounts.get('ws_eur'))?.creditsBalance, 1000)

  const subToken = stripe.grantSpt({ amountCap: 2500, currency: 'eur', profileId: 'profile_test' })
  const subscribed = await payvora.purchases.paySubscription({ accountId: 'ws_spt', planId: plan.id, billingInterval: 'month', channel: 'spt', currency: 'eur', idempotencyKey: 'sub-spt', sharedPaymentToken: subToken })
  assert.equal(subscribed.status, 'paid')
  assert.equal((await payvora.accounts.get('ws_spt'))?.creditsBalance, 1000)
  const subscriptionId = (await payvora.accounts.get('ws_spt'))?.stripeSubscriptionId
  assert.ok(subscriptionId)
  await payvora.webhooks.handleEvent(stripe.emitRenewal(subscriptionId!))
  assert.equal((await payvora.accounts.get('ws_spt'))?.creditsBalance, 2000)
  const subLogs = await payvora.admin.listPayments({ accountId: 'ws_spt', planId: plan.id })
  assert.equal(subLogs.items.some((item) => item.type === 'initial' && item.channel === 'spt'), true)
  assert.equal(subLogs.items.some((item) => item.type === 'renewal' && item.channel === 'invoice'), true)

  const packToken = stripe.grantSpt({ amountCap: 450, currency: 'eur', profileId: 'profile_test' })
  const packed = await payvora.purchases.payCreditPackage({ accountId: 'ws_spt', packageId: pack.id, channel: 'spt', currency: 'eur', idempotencyKey: 'pack-spt', sharedPaymentToken: packToken })
  assert.equal(packed.status, 'paid')
  assert.equal((await payvora.accounts.get('ws_spt'))?.creditsBalance, 2100)
  stripe.armSptPending('pack-pending')
  const pendingToken = stripe.grantSpt({ amountCap: 450, currency: 'eur', profileId: 'profile_test' })
  await assert.rejects(() => payvora.purchases.payCreditPackage({ accountId: 'ws_spt', packageId: pack.id, channel: 'spt', currency: 'eur', idempotencyKey: 'pack-pending', sharedPaymentToken: pendingToken }), (error: PayvoraError) => error.code === 'PAYMENT_PENDING')
  await assert.rejects(() => payvora.purchases.paySubscription({ accountId: 'ws_spt', planId: plan.id, billingInterval: 'month', channel: 'checkout', currency: 'eur', idempotencyKey: 'sub-conflict', ...urls }), (error: PayvoraError) => error.code === 'CHANNEL_CONFLICT')

  const quote = await payvora.quotes.create({ oneTimePriceId: offer.id, currency: 'eur', input: {} })
  const order = await payvora.orders.create({ quoteId: quote.id, idempotencyKey: 'once-spt' })
  const onceToken = stripe.grantSpt({ amountCap: 450, currency: 'eur', profileId: 'profile_test' })
  const paid = await payvora.orders.paySpt({ orderId: order.orderId, accessToken: order.accessToken!, sharedPaymentToken: onceToken, idempotencyKey: 'once-spt-pay' })
  assert.equal(paid.result.oneTimePriceId, offer.id)
  assert.equal(paid.result.slug, 'm2m-export')
  const again = await payvora.orders.get({ orderId: order.orderId, accessToken: order.accessToken! })
  assert.deepEqual(again.result, paid.result)
  const receipt = await payvora.orders.receipt({ orderId: order.orderId, accessToken: order.accessToken! })
  assert.equal(receipt.channel, 'spt')
  assert.equal(receipt.amountMinor, 450)
  const partial = await payvora.orders.requestRefund({ orderId: order.orderId, accessToken: order.accessToken!, amountMinor: 100, reason: 'partial' })
  assert.equal(partial.paymentStatus, 'partially_refunded')
  const refunds = await payvora.admin.listPayments({ oneTimePriceId: offer.id, type: 'refund' })
  assert.equal(refunds.items[0]?.amountCents, -100)

  const checkoutQuote = await payvora.quotes.create({ oneTimePriceId: offer.id, input: {} })
  const checkoutOrder = await payvora.orders.create({ quoteId: checkoutQuote.id, idempotencyKey: 'once-checkout' })
  const checkoutPay = await payvora.orders.payCheckout({ orderId: checkoutOrder.orderId, accessToken: checkoutOrder.accessToken!, idempotencyKey: 'once-checkout-pay', ...urls })
  await payvora.webhooks.handleEvent(stripe.completeCheckout(checkoutPay.sessionId))
  assert.equal((await payvora.orders.get({ orderId: checkoutOrder.orderId, accessToken: checkoutOrder.accessToken! })).fulfillmentStatus, 'succeeded')

  const mppQuote = await payvora.quotes.create({ oneTimePriceId: offer.id, currency: 'usd', input: {} })
  const mppOrder = await payvora.orders.create({ quoteId: mppQuote.id, idempotencyKey: 'once-mpp' })
  const challenge = await payvora.orders.payMpp({ orderId: mppOrder.orderId, accessToken: mppOrder.accessToken! })
  assert.equal(challenge.status, 402)
  const credential = stripe.issueMppCredential(challenge.challengeId, challenge.amountMinor, challenge.currency, 'profile_test')
  const mppPaid = await payvora.orders.payMpp({ orderId: mppOrder.orderId, accessToken: mppOrder.accessToken!, paymentCredential: credential, challengeId: challenge.challengeId })
  assert.equal(mppPaid.status, 200)

  const cancelQuote = await payvora.quotes.create({ oneTimePriceId: offer.id, input: {} })
  const cancelOrder = await payvora.orders.create({ quoteId: cancelQuote.id, idempotencyKey: 'once-cancel' })
  await payvora.orders.cancel({ orderId: cancelOrder.orderId, accessToken: cancelOrder.accessToken! })
  await assert.rejects(() => payvora.orders.paySpt({ orderId: cancelOrder.orderId, accessToken: cancelOrder.accessToken!, sharedPaymentToken: 'spt', idempotencyKey: 'canceled' }), (error: PayvoraError) => error.code === 'ORDER_NOT_CANCELABLE')
  await assert.rejects(() => payvora.orders.cancel({ orderId: order.orderId, accessToken: order.accessToken! }), (error: PayvoraError) => error.code === 'ORDER_NOT_CANCELABLE')

  const handler = createPayvoraHandler({ payvora, authenticate: async (request) => request.headers.get('x-admin') ? { isAdmin: true, accountId: 'admin' } : { accountId: 'ws_spt', isOwner: true } })
  const adminRefund = await handler(new Request('http://merchant.test/v1/admin/refunds', { method: 'POST', headers: { 'x-admin': '1' }, body: JSON.stringify({ orderId: order.orderId, amountMinor: 350 }) }))
  assert.equal(adminRefund.status, 200)
  const adminBody = await adminRefund.json()
  assert.equal(adminBody.paymentStatus, 'refunded')
  const seededHttp = await handler(new Request('http://merchant.test/v1/admin/catalog/sync', { method: 'POST', headers: { 'x-admin': '1' } }))
  assert.equal(seededHttp.status, 200)
  const mcp = createMcpServer(payvora)
  const rejected = await mcp.handle({ id: 9, method: 'tools/call', params: { name: 'pay_order', arguments: { orderId: 'ord', accessToken: 'tok', successUrl: 'https://app.test/ok', cancelUrl: 'https://app.test/no', idempotencyKey: 'mcp', sharedPaymentToken: 'secret' } } }) as { error?: { data?: { code?: string } } }
  assert.equal(rejected.error?.data?.code, 'INVALID_INPUT')
  assert.equal(JSON.stringify(rejected).includes('secret'), false)
  const plansTool = await mcp.handle({ id: 10, method: 'tools/call', params: { name: 'list_plans', arguments: {} } }) as { result?: { content?: Array<{ text?: string }> } }
  assert.match(plansTool.result?.content?.[0]?.text ?? '', /eur/)
  const llms = await payvora.discovery.merchantLlms()
  assert.match(llms, /m2m-export/)
  assert.match(llms, /planId/)
  const pendingPurchase = await payvora.store.findOpenPurchase('ws_spt')
  assert.ok(pendingPurchase?.paymentIntentId)
  await payvora.webhooks.handleEvent({ id: 'evt_pack_paid', type: 'payment_intent.succeeded', data: { object: { id: pendingPurchase.paymentIntentId } } })
  assert.equal((await payvora.accounts.get('ws_spt'))?.creditsBalance, 2200)
  await payvora.store.updatePurchase(pendingPurchase.id, { state: 'processing' })
  await payvora.webhooks.handleEvent({ id: 'evt_pack_paid_retry', type: 'payment_intent.succeeded', data: { object: { id: pendingPurchase.paymentIntentId } } })
  assert.equal((await payvora.accounts.get('ws_spt'))?.creditsBalance, 2200)
  const packLogs = await payvora.admin.listPayments({ accountId: 'ws_spt', packageId: pack.id, type: 'credit_package' })
  assert.equal(packLogs.items.filter((item: { providerObjectId?: string | null }) => item.providerObjectId === pendingPurchase.paymentIntentId).length, 1)

  const recoverToken = stripe.grantSpt({ amountCap: 2500, currency: 'eur', profileId: 'profile_test' })
  await payvora.purchases.paySubscription({ accountId: 'ws_recover', planId: plan.id, billingInterval: 'month', channel: 'spt', currency: 'eur', idempotencyKey: 'recover-sub', sharedPaymentToken: recoverToken })
  stripe.armSptPending('recover-pack')
  const recoverPackToken = stripe.grantSpt({ amountCap: 450, currency: 'eur', profileId: 'profile_test' })
  await assert.rejects(() => payvora.purchases.payCreditPackage({ accountId: 'ws_recover', packageId: pack.id, channel: 'spt', currency: 'eur', idempotencyKey: 'recover-pack', sharedPaymentToken: recoverPackToken }), (error: PayvoraError) => error.code === 'PAYMENT_PENDING')
  const stuck = await payvora.store.findOpenPurchase('ws_recover')
  assert.ok(stuck?.paymentIntentId)
  const stuckIntent = stripe.paymentIntents.get(stuck.paymentIntentId)
  assert.ok(stuckIntent)
  stuckIntent.status = 'succeeded'
  await payvora.store.db.run('UPDATE payvora_purchases SET updated_at=? WHERE id=?', ['2000-01-01T00:00:00.000Z', stuck.id])
  const recovered = await payvora.reconcile({ dryRun: false })
  assert.equal(recovered.recoveredPurchases.includes(stuck.id), true)
  assert.equal((await payvora.accounts.get('ws_recover'))?.creditsBalance, 1100)

  const mppPack = await payvora.purchases.payCreditPackage({ accountId: 'ws_eur', packageId: pack.id, channel: 'mpp', currency: 'eur', idempotencyKey: 'pack-mpp' })
  assert.equal(mppPack.status, 402)
  const packCredential = stripe.issueMppCredential(mppPack.challengeId, mppPack.amountMinor, mppPack.currency, 'profile_test')
  const mppPackPaid = await payvora.purchases.payCreditPackage({ accountId: 'ws_eur', packageId: pack.id, channel: 'mpp', currency: 'eur', idempotencyKey: 'pack-mpp', paymentCredential: packCredential, challengeId: mppPack.challengeId })
  assert.equal(mppPackPaid.status, 200)
  assert.equal((await payvora.accounts.get('ws_eur'))?.creditsBalance, 1100)
  await payvora.catalog.upsertOneTimeCurrency({ offerId: offer.id, currency: 'eur', amountCents: 450, creditsGranted: 25 })
  const accountQuote = await payvora.quotes.create({ oneTimePriceId: offer.id, currency: 'eur', accountId: 'ws_catalog', input: {} })
  const accountOrder = await payvora.orders.create({ quoteId: accountQuote.id, idempotencyKey: 'once-account' })
  const accountToken = stripe.grantSpt({ amountCap: 450, currency: 'eur', profileId: 'profile_test' })
  await payvora.orders.paySpt({ orderId: accountOrder.orderId, accessToken: accountOrder.accessToken!, sharedPaymentToken: accountToken, idempotencyKey: 'once-account-pay' })
  assert.equal((await payvora.accounts.get('ws_catalog'))?.creditsBalance, 25)
  const onceSession = await payvora.checkout.createOneTime({ accountId: 'ws_eur', priceId: offer.id, currency: 'eur', ...urls })
  await payvora.webhooks.handleEvent(stripe.completeCheckout(onceSession.id))
  assert.equal((await payvora.accounts.get('ws_eur'))?.creditsBalance, 1125)

  const starter = await seedStarterCatalog(payvora)
  assert.ok(starter.planId)
  assert.ok(starter.synced?.oneTime.length)
  assert.equal((await payvora.services.list()).some((service) => service.id === 'starter-document'), true)
  await payvora.close()

  const dir = mkdtempSync(path.join(tmpdir(), 'payvora-catalog-'))
  const seededCli = await catalogCommand('seed', { PAYVORA_DATABASE_URL: `sqlite:${dir}/payvora.sqlite`, PAYVORA_FEATURES: 'all', PAYVORA_STRIPE_MODE: 'fake', PAYVORA_STRIPE_WEBHOOK_SECRET: 'whsec_test' }, undefined, { starter: true })
  assert.equal(seededCli !== null && typeof seededCli === 'object' && 'planId' in seededCli, true)
  rmSync(dir, { recursive: true, force: true })
})
