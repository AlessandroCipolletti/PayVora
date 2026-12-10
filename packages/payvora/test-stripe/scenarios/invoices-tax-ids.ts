import { ownerHeaders, paidPlan, urls } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const invoicesTaxIds: Scenario = {
  id: 'invoices-tax-ids',
  description: 'List and retrieve invoices, and create, list, and delete a customer tax id.',
  features: ['catalog', 'subscriptions'],
  capabilities: ['invoiceListing', 'customerTaxIds'],
  realStripeMethods: ['listInvoices', 'retrieveInvoice', 'listTaxIds', 'createTaxId', 'deleteTaxId'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const accountId = ctx.ids.account('invoices')
    const plan = await paidPlan(ctx, 'Invoice plan', 2000, 1500)
    const session = await ctx.payvora.checkout.createSubscription({ accountId, planId: plan.id, billingInterval: 'month', ...urls })
    await ctx.act.completeCheckout(session.id)
    const account = await ctx.payvora.accounts.get(accountId)
    ctx.clock.noteShortestInterval('month')
    await ctx.act.renew(account.stripeSubscriptionId)
    const listed = await ctx.payvora.invoices.list({ accountId })
    ctx.assert.ok(listed.length > 0)
    const invoice = await ctx.payvora.invoices.get({ accountId, invoiceId: listed[0].id })
    ctx.assert.equal(invoice.id, listed[0].id)
    const httpList = await fetch(`${ctx.http.baseUrl}/v1/accounts/${accountId}/invoices`, { headers: ownerHeaders(accountId) })
    ctx.assert.equal(httpList.status, 200)
    const httpInvoice = await fetch(`${ctx.http.baseUrl}/v1/accounts/${accountId}/invoices/${listed[0].id}`, { headers: ownerHeaders(accountId) })
    ctx.assert.equal(httpInvoice.status, 200)
    const httpInvoiceBody = await httpInvoice.json() as { id?: string }
    ctx.assert.equal(httpInvoiceBody.id, listed[0].id)
    const created = await ctx.payvora.accounts.addTaxId({ accountId, type: 'eu_vat', value: 'DE123456789' })
    const ids = await ctx.payvora.accounts.listTaxIds(accountId)
    ctx.assert.equal(ids.some((item: { id: string }) => item.id === created.id), true)
    const httpTaxIds = await fetch(`${ctx.http.baseUrl}/v1/accounts/${accountId}/tax-ids`, { headers: ownerHeaders(accountId) })
    ctx.assert.equal(httpTaxIds.status, 200)
    const httpDelete = await fetch(`${ctx.http.baseUrl}/v1/accounts/${accountId}/tax-ids/${created.id}`, { method: 'DELETE', headers: ownerHeaders(accountId) })
    ctx.assert.equal(httpDelete.status, 200)
    const httpCreate = await fetch(`${ctx.http.baseUrl}/v1/accounts/${accountId}/tax-ids`, {
      method: 'POST',
      headers: ownerHeaders(accountId),
      body: JSON.stringify({ type: 'eu_vat', value: 'DE123456789' }),
    })
    ctx.assert.equal(httpCreate.status, 201)
    const httpBody = await httpCreate.json() as { id: string }
    await ctx.payvora.accounts.deleteTaxId({ accountId, taxId: httpBody.id })
    const remaining = await ctx.payvora.accounts.listTaxIds(accountId)
    ctx.assert.equal(remaining.some((item: { id: string }) => item.id === created.id || item.id === httpBody.id), false)
  },
}
