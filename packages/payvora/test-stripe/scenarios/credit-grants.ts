import { STRIPE_API_VERSION } from '../../dist/stripe/version.js'
import { assertCharge, forAccount, getJson, paidPlan, paymentOf, subscribe, urls } from '../scenario-kit.js'
import type { Scenario, ScenarioContext } from '../types.js'

export const creditGrants: Scenario = {
  id: 'credit-grants',
  description: 'Checkout, renewal, a credit pack, a one-time price, and a custom contract each grant credits, and a debit shows in the ledger.',
  features: ['catalog', 'subscriptions', 'credits', 'account-purchases', 'custom-contracts'],
  capabilities: ['creditLedger', 'subscriptionCheckout', 'offSessionCreditPacks', 'oneTimePrices', 'customContracts'],
  realStripeMethods: ['createCheckoutSession', 'payOffSession', 'createSendInvoiceSubscription', 'ensureOneTimePrice'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const plan = await paidPlan(ctx, 'Grant plan', 2000, 1500, 100)
    const accountId = ctx.ids.account('grants')
    const started = await subscribe(ctx, accountId, plan.id)
    ctx.clock.noteShortestInterval('month')
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 100)
    assertCharge(ctx, await paymentOf(ctx, accountId, 'initial'), 2000)

    const renewed = ctx.events.waitForEvent('subscription.renewed', forAccount(accountId), 180000)
    await ctx.act.renew(started.stripeSubscriptionId ?? '')
    await renewed
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 200)
    assertCharge(ctx, await paymentOf(ctx, accountId, 'renewal'), 2000)

    const pack = await ctx.payvora.catalog.upsertCreditPackage({ slug: ctx.ids.slug('grant-pack'), name: 'Grant pack', creditsAmount: 30, amountCents: 500 })
    await ctx.payvora.catalog.syncCreditPackage(pack.id)
    const bought = await ctx.payvora.purchases.buyCreditPackageOffSession({ accountId, packageId: pack.id, ...urls, idempotencyKey: ctx.ids.idempotency('grant-pack') })
    ctx.assert.equal(bought.status, 'paid')
    const afterPack = await ctx.payvora.credits.getBalance(accountId)
    ctx.assert.equal(afterPack.available, 230)
    ctx.assert.equal(afterPack.byBucket.topup, 30)
    assertCharge(ctx, await paymentOf(ctx, accountId, 'credit_package'), 500)

    const once = await ctx.payvora.catalog.upsertOneTimePrice({ slug: ctx.ids.slug('grant-once'), name: 'Grant once', amountCents: 900, currency: 'usd', creditsGranted: 15 })
    await ctx.payvora.catalog.syncOneTimePrice(once.id)
    const session = await ctx.payvora.checkout.createOneTime({ accountId, priceId: once.id, ...urls, idempotencyKey: ctx.ids.idempotency('grant-once') })
    await ctx.act.completeCheckout(session.id)
    ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, 245)
    assertCharge(ctx, await paymentOf(ctx, accountId, 'one_time'), 900)

    await ctx.payvora.credits.tryDebit({ accountId, amount: 10, reason: 'draw', idempotencyKey: ctx.ids.idempotency('grant-draw') })
    const balance = await ctx.payvora.credits.getBalance(accountId)
    ctx.assert.equal(balance.available, 235)
    const ledger = await ctx.payvora.credits.listLedger({ accountId, limit: 20 })
    ctx.assert.ok(ledger.items.some((item) => item.kind === 'debit' && item.reason === 'draw'))
    const httpLedger = await getJson(ctx, `/v1/accounts/${accountId}/credits/ledger?kind=debit`, accountId)
    const httpBalance = await getJson(ctx, `/v1/accounts/${accountId}/credits/balance`, accountId)
    ctx.assert.equal(httpLedger.status, 200)
    ctx.assert.ok(Array.isArray(httpLedger.json?.items) && httpLedger.json.items.length > 0)
    ctx.assert.equal(httpBalance.status, 200)
    ctx.assert.equal(httpBalance.json?.available, balance.available)
    const reasons = ledger.items.map((item) => item.reason)
    ctx.assert.ok(reasons.includes('subscription_checkout'))
    ctx.assert.ok(reasons.includes('subscription_renewal'))
    ctx.assert.ok(reasons.includes('credit_package'))
    ctx.assert.ok(reasons.includes('one_time_price'))

    await grantContract(ctx, ctx.ids.account('contract'), 80, 2500)
  },
}

async function grantContract(ctx: ScenarioContext, accountId: string, credits: number, amount: number): Promise<void> {
  await ctx.payvora.accounts.ensure(accountId)
  await ctx.payvora.accounts.updateCustomer({ accountId, email: 'payvora-suite@example.com', name: 'Suite' })
  const created = await ctx.payvora.admin.createCustomContract({
    accountId,
    name: 'Grant contract',
    creditsPerPeriod: credits,
    unitAmountMinor: amount,
    currency: 'usd',
    interval: 'month',
    collectionMethod: 'send_invoice',
  })
  const contract = created.contract
  if (!contract?.stripeInvoiceId || !contract.stripeSubscriptionId) {
    throw new Error('The custom contract did not open an invoice')
  }
  const posted = await ctx.act.postWebhook({
    id: `evt_${ctx.runId}_contract`.replace(/[^A-Za-z0-9_]/g, '_'),
    object: 'event',
    api_version: STRIPE_API_VERSION,
    type: 'invoice.paid',
    data: {
      object: {
        id: contract.stripeInvoiceId,
        object: 'invoice',
        billing_reason: 'subscription_create',
        subscription: contract.stripeSubscriptionId,
        amount_paid: amount,
        subtotal: amount,
        total_discount_amounts: [{ amount: 0 }],
        total_taxes: [{ amount: 0 }],
        total: amount,
        currency: 'usd',
      },
    },
  })
  if (posted.status >= 400) {
    throw new Error(posted.text || 'Contract invoice webhook failed')
  }
  ctx.assert.equal((await ctx.payvora.credits.getBalance(accountId)).available, credits)
  assertCharge(ctx, await paymentOf(ctx, accountId, 'initial'), amount)
  const ledger = await ctx.payvora.credits.listLedger({ accountId, limit: 10 })
  ctx.assert.ok(ledger.items.some((item) => item.reason === 'custom_contract'))
}
