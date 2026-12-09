import type { PaymentChannel } from '../../config.js'
import type { ModuleHost } from './host.js'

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
    }),
    merchantLlms: async () => {
      const services = await host.services.list()
      const plans = await host.catalog.listPublicPlans()
      const packs = await host.catalog.listCreditPackages(true)
      const offers = await host.catalog.listOneTimePrices(true)
      const lines = ['# Merchant payments', '', 'Paid capabilities exposed by this Payvora host.', '', 'The host stores planId, packageId, and oneTimePriceId on its own products. Payvora does not list host products.', '']
      if (plans.length) {
        lines.push('## Plans')
        for (const plan of plans) lines.push(`- ${plan.slug} (${plan.id}): ${plan.name}; currencies ${plan.currencies.join(', ')}`)
        lines.push('')
      }
      if (packs.length) {
        lines.push('## Credit packages')
        for (const pack of packs) lines.push(`- ${pack.slug} (${pack.id}): ${pack.name}; ${pack.prices.map((price: { currency: string; amountCents: number }) => `${price.currency} ${price.amountCents}`).join(', ')}`)
        lines.push('')
      }
      if (offers.length) {
        lines.push('## One-time prices')
        for (const offer of offers) lines.push(`- ${offer.slug} (${offer.id}): ${offer.name}; ${offer.prices.map((price: { currency: string; amountCents: number }) => `${price.currency} ${price.amountCents}`).join(', ')}`)
        lines.push('')
      }
      if (services.length) {
        lines.push('## Services')
        for (const service of services) lines.push(`- ${service.id} (${service.version}): ${service.description}`)
        lines.push('')
      }
      lines.push('Use GET /v1/plans, GET /v1/credit-packages, GET /v1/one-time-prices, GET /v1/services, POST /v1/quotes, and POST /v1/orders.')
      lines.push('Plans and credit packages require an account. One-time catalog prices and services can be bought as a guest. The order access token stays valid for repeat result downloads.')
      lines.push('Agents do not send a new shared payment token for subscription renewals. Stripe invoices the customer.')
      return lines.join('\n')
    },
    openapi: () => host.buildOpenApi(),
  }
}
