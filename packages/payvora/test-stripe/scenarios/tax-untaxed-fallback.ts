import { forAccount, paidPlan, paymentIds, paymentOf, rejectionCode, subscribe, urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const taxUntaxedFallback: Scenario = {
  id: 'tax-untaxed-fallback',
  description: 'A missing location with charge_untaxed pays without tax. A tax id error does not charge, and a real tax error retries untaxed.',
  features: ['catalog', 'subscriptions', 'credits', 'account-purchases'],
  capabilities: ['offSessionCreditPacks', 'automaticTax'],
  realStripeMethods: ['payOffSession', 'retrieveCustomerTax'],
  revalidates: [],
  requires: ['tax'],
  tier: 'api',
  backends: ['fake', 'stripe'],
  tax: { mode: 'stripe_tax', defaultTaxBehavior: 'exclusive', defaultTaxCode: 'txcd_10000000', onCalculationError: 'charge_untaxed' },
  async run(ctx) {
    const plan = await paidPlan(ctx, 'Untaxed plan', 2000, 1500, 100)
    const accountId = ctx.ids.account('tax-untaxed')
    const account = await subscribe(ctx, accountId, plan.id)
    const customerId = account.stripeCustomerId ?? ''
    if (ctx.stripeBackend.kind === 'fake') {
      await ctx.act.markTaxLocation(customerId, 'unrecognized_location')
    }
    const stripe = ctx.payvora.stripe
    if (!stripe) {
      throw new Error('Stripe is not configured')
    }
    ctx.assert.equal((await stripe.retrieveCustomerTax(customerId)).status, 'unrecognized_location')
    const pack = await ctx.payvora.catalog.upsertCreditPackage({ slug: ctx.ids.slug('untaxed-pack'), name: 'Untaxed pack', creditsAmount: 10, amountCents: 500 })
    await ctx.payvora.catalog.syncCreditPackage(pack.id)
    const pending = ctx.events.waitForEvent('tax.charged_untaxed', forAccount(accountId), 15000)
    const paid = await ctx.payvora.purchases.buyCreditPackageOffSession({ accountId, packageId: pack.id, ...urls, idempotencyKey: ctx.ids.idempotency('untaxed') })
    const event = await pending
    ctx.assert.equal(paid.status, 'paid')
    ctx.assert.equal(event.data?.code, 'unrecognized_location')
    ctx.assert.equal(event.data?.path, 'credit_package_off_session')
    ctx.assert.equal(event.data?.amount, 500)
    const payment = await paymentOf(ctx, accountId, 'credit_package')
    ctx.assert.equal(payment.taxStatus, 'untaxed')
    ctx.assert.equal(payment.taxMinor, 0)
    ctx.assert.equal(payment.totalMinor, 500)
    if (ctx.stripeBackend.kind !== 'fake') {
      return
    }
    await ctx.act.placeTaxAddress(customerId)
    await ctx.act.markTaxLocation(customerId, 'supported')
    await ctx.act.armTaxCalculation('tax_id_invalid')
    const before = await paymentIds(ctx, accountId, 'credit_package')
    const refused = await rejectionCode(() => ctx.payvora.purchases.buyCreditPackageOffSession({ accountId, packageId: pack.id, ...urls, idempotencyKey: ctx.ids.idempotency('tax-id') }))
    ctx.assert.equal(refused, 'STRIPE_ERROR')
    ctx.assert.equal((await paymentIds(ctx, accountId, 'credit_package')).size, before.size)
    for (const code of ['customer_tax_location_invalid', 'invalid_tax_location', 'stripe_tax_inactive']) {
      await ctx.act.armTaxCalculation(code)
      const seen = await paymentIds(ctx, accountId, 'credit_package')
      const retry = ctx.events.waitForEvent('tax.charged_untaxed', (item) => item.accountId === accountId && item.data?.code === code, 15000)
      const recovered = await ctx.payvora.purchases.buyCreditPackageOffSession({ accountId, packageId: pack.id, ...urls, idempotencyKey: ctx.ids.idempotency(code) })
      const retried = await retry
      ctx.assert.equal(recovered.status, 'paid')
      ctx.assert.equal(retried.data?.code, code)
      ctx.assert.equal(retried.data?.path, 'credit_package_off_session')
      const untaxed = await paymentOf(ctx, accountId, 'credit_package', seen)
      ctx.assert.equal(untaxed.taxStatus, 'untaxed')
      ctx.assert.equal(untaxed.taxMinor, 0)
      ctx.assert.equal(untaxed.totalMinor, 500)
    }
    await ctx.act.armTaxCalculation(null)
  },
}
