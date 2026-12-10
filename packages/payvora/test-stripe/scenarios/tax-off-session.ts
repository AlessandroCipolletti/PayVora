import { paidPlan, paymentOf, subscribeTaxed, urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

const amount = 500

export const taxOffSession: Scenario = {
  id: 'tax-off-session',
  description: 'A customer in the registered jurisdiction pays a non-zero tax off session, and the payment matches the invoice.',
  features: ['catalog', 'subscriptions', 'credits', 'account-purchases'],
  capabilities: ['offSessionCreditPacks', 'automaticTax'],
  realStripeMethods: ['payOffSession', 'retrieveInvoice'],
  revalidates: [],
  requires: ['tax'],
  tier: 'api',
  backends: ['fake', 'stripe'],
  tax: { mode: 'stripe_tax', defaultTaxBehavior: 'exclusive', defaultTaxCode: 'txcd_10000000' },
  async run(ctx) {
    const plan = await paidPlan(ctx, 'Taxed pack plan', 2000, 1500, 100)
    const accountId = ctx.ids.account('tax-pack')
    await subscribeTaxed(ctx, accountId, plan.id)
    const pack = await ctx.payvora.catalog.upsertCreditPackage({ slug: ctx.ids.slug('tax-pack'), name: 'Taxed pack', creditsAmount: 30, amountCents: amount, taxBehavior: 'exclusive' })
    await ctx.payvora.catalog.syncCreditPackage(pack.id)
    const bought = await ctx.payvora.purchases.buyCreditPackageOffSession({ accountId, packageId: pack.id, ...urls, idempotencyKey: ctx.ids.idempotency('tax-pack') })
    ctx.assert.equal(bought.status, 'paid')
    const stripe = ctx.payvora.stripe
    if (!stripe || !bought.invoiceId) {
      throw new Error('The taxed invoice was not created')
    }
    const invoice = await stripe.retrieveInvoice(bought.invoiceId)
    const payment = await paymentOf(ctx, accountId, 'credit_package')
    ctx.assert.equal(payment.subtotalMinor, invoice.subtotal)
    ctx.assert.equal(payment.discountMinor, invoice.discount)
    ctx.assert.equal(payment.taxMinor, invoice.tax)
    ctx.assert.equal(payment.totalMinor, invoice.total)
    ctx.assert.equal(payment.taxStatus, 'taxed')
    ctx.assert.equal(payment.taxBehavior, 'exclusive')
    ctx.assert.equal(payment.taxEstimated, false)
    ctx.assert.ok((payment.taxMinor ?? 0) > 0)
    const subtotal = invoice.subtotal ?? 0
    const discount = invoice.discount ?? 0
    const tax = invoice.tax ?? 0
    ctx.assert.equal(subtotal, amount)
    ctx.assert.equal(invoice.total, subtotal - discount + tax)
  },
}
