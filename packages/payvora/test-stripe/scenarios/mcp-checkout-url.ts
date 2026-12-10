import { registerGuestService } from '../scenario-kit.js'
import type { Scenario } from '../types.js'

export const mcpCheckoutUrl: Scenario = {
  id: 'mcp-checkout-url',
  description: 'payvora mcp over stdio returns a Checkout URL for a catalog item.',
  features: ['catalog', 'guest-orders'],
  capabilities: ['mcpStdio'],
  realStripeMethods: ['createCheckoutSession'],
  revalidates: [],
  requires: [],
  tier: 'api',
  backends: ['fake', 'stripe'],
  async run(ctx) {
    await registerGuestService(ctx, 'doc', 500)
    const url = await ctx.act.mcpCheckoutUrl(ctx.databaseUrl, 'catalog,guest-orders', 'doc')
    ctx.assert.match(url, /checkout\.stripe/)
  },
}
