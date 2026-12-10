import { PayvoraError } from '../../errors.js'
import type { StripeInvoice } from '../../stripe/types.js'
import type { ModuleHost } from './host.js'

export function createInvoices(host: ModuleHost) {
  return {
    list: async (input: { accountId: string; status?: string; limit?: number }) => {
      const customerId = await customerFor(host, input.accountId)
      const invoices = await host.requireStripe().listInvoices({ customerId, status: input.status, limit: input.limit })
      return invoices.map(presentInvoice)
    },
    get: async (input: { accountId: string; invoiceId: string }) => {
      const customerId = await customerFor(host, input.accountId)
      const invoice = await host.requireStripe().retrieveInvoice(input.invoiceId)
      if (invoice.customerId && invoice.customerId !== customerId) throw new PayvoraError('NOT_OWNER')
      return presentInvoice(invoice)
    },
  }
}

async function customerFor(host: ModuleHost, accountId: string): Promise<string> {
  const account = await (await host.use()).getAccount(accountId)
  if (!account?.stripeCustomerId) throw new PayvoraError('ACCOUNT_NOT_FOUND')
  return account.stripeCustomerId
}

function presentInvoice(invoice: StripeInvoice) {
  return {
    id: invoice.id,
    hostedInvoiceUrl: invoice.hostedInvoiceUrl,
    invoicePdf: invoice.invoicePdf,
    status: invoice.status,
    amountPaid: invoice.amountPaid,
    subtotal: invoice.subtotal ?? null,
    discount: invoice.discount ?? null,
    tax: invoice.tax ?? null,
    total: invoice.total ?? null,
    taxStatus: invoice.automaticTaxEnabled === false && invoice.automaticTaxDisabledReason === 'requires_location_inputs' ? 'untaxed' : invoice.automaticTaxEnabled ? 'taxed' : 'unknown',
    currency: invoice.currency,
    periodStart: invoice.periodStart,
    periodEnd: invoice.periodEnd,
  }
}
