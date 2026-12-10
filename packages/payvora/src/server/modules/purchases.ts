import { isPayvoraError, PayvoraError } from '../../errors.js'
import { requireFeature } from '../../features/runtime.js'
import type { ModuleHost } from './host.js'
import { taxedPayOffSession } from './tax-charge.js'
import { invoiceTax, storedTax } from './tax-record.js'

export function createPurchases(host: ModuleHost) {
  return {
    payCreditPackage: async (input: { accountId: string; packageId: string; channel: 'checkout' | 'spt' | 'mpp'; currency?: string; successUrl?: string; cancelUrl?: string; promotionCode?: string; idempotencyKey: string; sharedPaymentToken?: string; paymentCredential?: string; challengeId?: string; userId?: string }) =>
      host.payPurchase({ ...input, kind: 'credit_package', targetId: input.packageId }),
    buyCreditPackageOffSession: async (input: { accountId: string; packageId: string; currency?: string; successUrl: string; cancelUrl: string; idempotencyKey: string }) => {
      requireFeature(host, 'credits')
      const store = await host.use()
      const existing = await store.getLedger(`pack-offsession:${input.idempotencyKey}`)
      if (existing) return { status: 'paid' as const, replayed: true, balanceAfter: existing.balanceAfter, invoiceId: null }
      const account = await host.requirePackEligible(input.accountId)
      const pack = (await store.getPackage(input.packageId)) ?? (await store.getPackageBySlug(input.packageId))
      if (!pack?.isActive) throw new PayvoraError('PACKAGE_NOT_FOUND')
      const price = await host.requireSyncedPackagePrice(pack, input.currency)
      const customerId = await host.ensureCustomer(account)
      let paid: { status: string; invoiceId?: string; amountCents?: number; untaxedCode?: string } = { status: 'failed' }
      try {
        paid = await taxedPayOffSession(host, {
          customerId,
          priceId: price.stripePriceId,
          quantity: 1,
          metadata: { accountId: account.accountId, kind: 'credit_package', packageId: pack.id },
          idempotencyKey: `offsession-pack:${input.idempotencyKey}`,
          accountId: account.accountId,
          path: 'credit_package_off_session',
          amountMinor: price.amountCents,
        })
      } catch (error) {
        const stripeCode = isPayvoraError(error) && error.code === 'STRIPE_ERROR' ? String(error.details.code ?? '') : ''
        if (isPayvoraError(error) && (error.code === 'TAX_LOCATION_MISSING' || error.code === 'TAX_CALCULATION_FAILED' || stripeCode === 'failed' || stripeCode.includes('tax'))) {
          throw error
        }
        paid = { status: 'failed' }
      }
      if (paid.status === 'paid') {
        const granted = await host.credits.grant({ accountId: account.accountId, amount: pack.creditsAmount, reason: 'credit_package', idempotencyKey: `pack-offsession:${input.idempotencyKey}`, kind: 'topup', metadata: { invoiceId: paid.invoiceId ?? null, packageId: pack.id, sourceType: 'credit_package' } })
        const packInvoice = paid.invoiceId ? await host.requireStripe().retrieveInvoice(paid.invoiceId) : null
        const packTax = packInvoice ? invoiceTax(packInvoice, host.config.stripe.tax, price.taxBehavior ?? pack.taxBehavior, paid.untaxedCode) : invoiceTax({ amountPaid: paid.amountCents ?? price.amountCents }, host.config.stripe.tax, price.taxBehavior ?? pack.taxBehavior, paid.untaxedCode)
        await store.insertPayment({ accountId: account.accountId, type: 'credit_package', amountCents: paid.amountCents ?? price.amountCents, currency: price.currency, providerObjectId: paid.invoiceId, packageId: pack.id, channel: 'off_session', metadata: { packageId: pack.id, grantKey: `pack-offsession:${input.idempotencyKey}`, ...(paid.untaxedCode ? { untaxedCode: paid.untaxedCode } : {}) }, ...storedTax(packTax) })
        return { status: 'paid' as const, replayed: granted.replayed, balanceAfter: granted.balanceAfter, invoiceId: paid.invoiceId ?? null }
      }
      const session = await host.checkout.createCreditPackage({ accountId: account.accountId, packageId: pack.id, currency: input.currency, successUrl: input.successUrl, cancelUrl: input.cancelUrl, idempotencyKey: `offsession-checkout:${input.idempotencyKey}` })
      return { status: 'checkout' as const, url: session.url, id: session.id }
    },
    paySubscription: async (input: { accountId: string; planId: string; billingInterval: 'month' | 'year'; channel: 'checkout' | 'spt' | 'mpp'; currency?: string; successUrl?: string; cancelUrl?: string; promotionCode?: string; idempotencyKey: string; sharedPaymentToken?: string; paymentCredential?: string; challengeId?: string; userId?: string }) =>
      host.payPurchase({ ...input, kind: 'subscription', targetId: input.planId, billingInterval: input.billingInterval }),
  }
}
