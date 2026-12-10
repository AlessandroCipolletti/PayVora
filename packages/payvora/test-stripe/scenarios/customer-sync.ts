import type { Scenario } from '../types.js'

export const customerSync: Scenario = {
  id: 'customer-sync',
  description: 'Create a customer, then update the email and name.',
  features: ['core'],
  capabilities: ['accountCustomerSync'],
  realStripeMethods: ['createCustomer', 'updateCustomer'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    const accountId = ctx.ids.account('customer')
    const email = `buyer+${ctx.runId}@example.com`
    await ctx.payvora.accounts.ensure(accountId)
    await ctx.payvora.accounts.listTaxIds(accountId)
    const created = await ctx.payvora.accounts.get(accountId) as { stripeCustomerId?: string | null } | null
    ctx.assert.ok(created?.stripeCustomerId)
    const updated = await ctx.payvora.accounts.updateCustomer({
      accountId,
      email,
      name: 'Buyer Example',
      metadata: { note: 'local' },
    }) as { email?: string | null; name?: string | null; metadata?: Record<string, string> | null }
    ctx.assert.equal(updated.email, email)
    ctx.assert.equal(updated.name, 'Buyer Example')
    ctx.assert.equal(updated.metadata?.note, 'local')
    const customer = await ctx.stripeBackend.customer(created!.stripeCustomerId!)
    ctx.assert.equal(customer.metadata.account_id, accountId)
    ctx.assert.equal(customer.email, email)
    ctx.assert.equal(customer.name, 'Buyer Example')
    ctx.assert.equal(customer.metadata.note, undefined)
    if (ctx.stripeBackend.kind === 'stripe') {
      ctx.assert.equal(customer.metadata.payvora_test_run, ctx.runId)
    }
    const response = await fetch(`${ctx.http.baseUrl}/v1/accounts/${accountId}`, {
      headers: { 'x-payvora-account': accountId, 'x-payvora-role': 'owner' },
    })
    ctx.assert.equal(response.status, 200)
    const body = await response.json() as { email?: string }
    ctx.assert.equal(body.email, email)
    await ctx.events.deliverPendingEvents()
  },
}
