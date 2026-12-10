import type { Scenario } from '../types.js'

export const mpp: Scenario = {
  id: 'mpp',
  description: 'Machine payments stay unverified until Stripe documents a test-mode challenge and receipt.',
  features: ['catalog', 'guest-orders', 'agent-payments'],
  capabilities: ['mppChallenge'],
  realStripeMethods: [],
  revalidates: [],
  requires: ['mpp-access'],
  tier: 'api',
  backends: ['fake', 'stripe'],
  skipReason: 'Stripe does not document a test-mode MPP challenge and receipt',
  async run() {
    throw new Error('MPP stays skipped')
  },
}
