import { paidPlan, paymentIds, paymentOf, subscribeTaxed, urls } from '../scenario-kit.js'
import type { Scenario, ScenarioContext } from '../types.js'

const amount = 1000

export const taxInclusiveExclusive: Scenario = {
  id: 'tax-inclusive-exclusive',
  description: 'An exclusive price adds tax on top, and an inclusive price keeps the catalog amount as the total.',
  features: ['catalog', 'subscriptions', 'credits', 'account-purchases'],
  capabilities: ['offSessionCreditPacks', 'automaticTax'],
  realStripeMethods: ['payOffSession', 'retrieveInvoice'],
  revalidates: [],
  requires: ['tax'],
  tier: 'api',
  backends: ['fake', 'stripe'],
  tax: { mode: 'stripe_tax', defaultTaxBehavior: 'exclusive', defaultTaxCode: 'txcd_10000000' },
  async run(ctx) {
    const plan = await paidPlan(ctx, 'Tax behavior plan', 2000, 1500, 100)
    const accountId = ctx.ids.account('tax-behavior')
    await subscribeTaxed(ctx, accountId, plan.id)
    const exclusive = await ctx.payvora.catalog.upsertCreditPackage({ slug: ctx.ids.slug('tax-exclusive'), name: 'Exclusive pack', creditsAmount: 10, amountCents: amount, taxBehavior: 'exclusive' })
    const inclusive = await ctx.payvora.catalog.upsertCreditPackage({ slug: ctx.ids.slug('tax-inclusive'), name: 'Inclusive pack', creditsAmount: 10, amountCents: amount, taxBehavior: 'inclusive' })
    await ctx.payvora.catalog.syncCreditPackage(exclusive.id)
    await ctx.payvora.catalog.syncCreditPackage(inclusive.id)
    await buy(ctx, accountId, exclusive.id, 'exclusive')
    await buy(ctx, accountId, inclusive.id, 'inclusive')
  },
}

async function buy(ctx: ScenarioContext, accountId: string, packageId: string, behavior: 'exclusive' | 'inclusive') {
  const before = await paymentIds(ctx, accountId, 'credit_package')
  const bought = await ctx.payvora.purchases.buyCreditPackageOffSession({ accountId, packageId, ...urls, idempotencyKey: ctx.ids.idempotency(behavior) })
  ctx.assert.equal(bought.status, 'paid')
  const stripe = ctx.payvora.stripe
  if (!stripe || !bought.invoiceId) {
    throw new Error('The taxed invoice was not created')
  }
  const invoice = await stripe.retrieveInvoice(bought.invoiceId)
  const payment = await paymentOf(ctx, accountId, 'credit_package', before)
  ctx.assert.equal(payment.subtotalMinor, invoice.subtotal)
  ctx.assert.equal(payment.discountMinor, invoice.discount)
  ctx.assert.equal(payment.taxMinor, invoice.tax)
  ctx.assert.equal(payment.totalMinor, invoice.total)
  ctx.assert.equal(payment.taxStatus, 'taxed')
  ctx.assert.equal(payment.taxBehavior, behavior)
  const subtotal = invoice.subtotal ?? 0
  const discount = invoice.discount ?? 0
  const tax = invoice.tax ?? 0
  const total = invoice.total ?? 0
  ctx.assert.ok(tax > 0)
  if (behavior === 'exclusive') {
    ctx.assert.equal(subtotal, amount)
    ctx.assert.equal(total, subtotal - discount + tax)
    ctx.assert.ok(total > amount)
    return
  }
  ctx.assert.equal(total, amount)
}
