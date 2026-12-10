import type { PaymentChannel } from '../../config.js'
import { hasFeature } from '../../features/runtime.js'
import type { ModuleHost } from './host.js'
import { taxTreatmentFor } from './tax-record.js'

export function createDiscovery(host: ModuleHost) {
  return {
    paymentCapabilities: () => ({
      currency: host.config.currency,
      businessProfileId: host.config.stripe.businessProfileId ?? null,
      channels: (['checkout', 'spt', 'mpp'] as PaymentChannel[]).map((channel) => ({
        id: channel,
        supportedBySdk: true,
        configured: host.channelEnabled(channel) && (channel !== 'mpp' || Boolean(host.config.stripe.businessProfileId)),
        verifiedInTest: host.config.verifiedChannels.includes(channel),
        enabledLive: host.config.liveAuthorized && host.config.stripe.mode === 'live' && host.channelEnabled(channel) && (channel !== 'mpp' || Boolean(host.config.stripe.businessProfileId)),
      })),
      tax: {
        mode: host.config.stripe.tax.mode,
        checkout: taxTreatmentFor(host.config.stripe.tax, null),
        spt: 'final_amount_no_tax',
        mpp: 'final_amount_no_tax',
      },
    }),
    merchantLlms: async () => {
      const services = hasFeature(host, 'guest-orders') ? await host.services.list() : []
      const plans = hasFeature(host, 'catalog') ? await host.catalog.listPublicPlans() : []
      const packs = hasFeature(host, 'catalog') ? await host.catalog.listCreditPackages(true) : []
      const offers = hasFeature(host, 'catalog') ? await host.catalog.listOneTimePrices(true) : []
      const store = hasFeature(host, 'catalog') ? await host.use() : null
      const lines = ['# Merchant payments', '', 'Paid capabilities exposed by this Payvora host.', '', 'The host stores planId, packageId, and oneTimePriceId on its own products. Payvora does not list host products.', '']
      if (plans.length) {
        lines.push('## Plans')
        for (const plan of plans) {
          const prices = store ? await store.listPrices(plan.id) : []
          const behavior = prices.find((price) => price.interval === 'month')?.taxBehavior ?? null
          lines.push(`- ${plan.slug} (${plan.id}): ${plan.name}; currencies ${plan.currencies.join(', ')}; tax ${taxTreatmentFor(host.config.stripe.tax, behavior)}`)
        }
        lines.push('')
      }
      if (packs.length) {
        lines.push('## Credit packages')
        for (const pack of packs) lines.push(`- ${pack.slug} (${pack.id}): ${pack.name}; ${pack.prices.map((price: { currency: string; amountCents: number }) => `${price.currency} ${price.amountCents}`).join(', ')}; tax ${taxTreatmentFor(host.config.stripe.tax, pack.taxBehavior)}`)
        lines.push('')
      }
      if (offers.length) {
        lines.push('## One-time prices')
        for (const offer of offers) lines.push(`- ${offer.slug} (${offer.id}): ${offer.name}; ${offer.prices.map((price: { currency: string; amountCents: number }) => `${price.currency} ${price.amountCents}`).join(', ')}; tax ${taxTreatmentFor(host.config.stripe.tax, offer.taxBehavior)}`)
        lines.push('')
      }
      if (services.length) {
        lines.push('## Services')
        for (const service of services) lines.push(`- ${service.id} (${service.version}): ${service.description}; tax ${taxTreatmentFor(host.config.stripe.tax, host.handlers?.get(service.id)?.pricing?.taxBehavior)}`)
        lines.push('')
      }
      const routeHints = []
      if (hasFeature(host, 'catalog')) {
        routeHints.push('GET /v1/plans', 'GET /v1/credit-packages', 'GET /v1/one-time-prices')
      }
      if (hasFeature(host, 'guest-orders')) {
        routeHints.push('GET /v1/services', 'POST /v1/quotes', 'POST /v1/orders')
      }
      if (routeHints.length) {
        const last = routeHints.pop()
        lines.push(`Use ${routeHints.length ? `${routeHints.join(', ')}, and ${last}` : last}.`)
      }
      lines.push('Plans and credit packages require an account. One-time catalog prices and services can be bought as a guest. The order access token stays valid for repeat result downloads.')
      lines.push('Agents do not send a new shared payment token for subscription renewals. Stripe invoices the customer.')
      lines.push('An SPT or MPP charge is a final amount with no tax added. Checkout may add tax when taxTreatment is added_at_checkout. Inclusive prices already include tax. Payvora does not estimate tax on a quote.')
      return lines.join('\n')
    },
    openapi: () => host.buildOpenApi(),
  }
}
