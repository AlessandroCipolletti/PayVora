import { forAccount, paidPlan, paymentIds, rejectionCode, subscribe, urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const taxLocationMissing: Scenario = {
  id: 'tax-location-missing',
  description: 'A customer with no valid tax location is refused off session, and the customer tax status is unrecognized.',
  features: ['catalog', 'subscriptions', 'credits', 'account-purchases'],
  capabilities: ['offSessionCreditPacks', 'automaticTax', 'customerTaxIds'],
  realStripeMethods: ['payOffSession', 'retrieveCustomerTax'],
  revalidates: [],
  requires: ['tax'],
  tier: 'api',
  backends: ['fake', 'stripe'],
  tax: { mode: 'stripe_tax', defaultTaxBehavior: 'exclusive', defaultTaxCode: 'txcd_10000000' },
  async run(ctx) {
    const plan = await paidPlan(ctx, 'Missing location plan', 2000, 1500, 100)
    const accountId = ctx.ids.account('tax-missing')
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
    const pack = await ctx.payvora.catalog.upsertCreditPackage({ slug: ctx.ids.slug('missing-pack'), name: 'Missing pack', creditsAmount: 10, amountCents: 500 })
    await ctx.payvora.catalog.syncCreditPackage(pack.id)
    const before = await paymentIds(ctx, accountId, 'credit_package')
    const pending = ctx.events.waitForEvent('tax.location_missing', forAccount(accountId), 15000)
    const code = await rejectionCode(() => ctx.payvora.purchases.buyCreditPackageOffSession({ accountId, packageId: pack.id, ...urls, idempotencyKey: ctx.ids.idempotency('missing') }))
    const event = await pending
    ctx.assert.equal(code, 'TAX_LOCATION_MISSING')
    ctx.assert.equal(event.data?.customerId, customerId)
    ctx.assert.equal(event.data?.path, 'credit_package_off_session')
    ctx.assert.equal((await paymentIds(ctx, accountId, 'credit_package')).size, before.size)
  },
}
