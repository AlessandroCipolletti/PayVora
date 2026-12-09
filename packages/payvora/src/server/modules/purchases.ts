import type { ModuleHost } from './host.js'

export function createPurchases(host: ModuleHost) {
  return {
    payCreditPackage: async (input: { accountId: string; packageId: string; channel: 'checkout' | 'spt' | 'mpp'; currency?: string; successUrl?: string; cancelUrl?: string; promotionCode?: string; idempotencyKey: string; sharedPaymentToken?: string; paymentCredential?: string; challengeId?: string; userId?: string }) =>
      host.payPurchase({ ...input, kind: 'credit_package', targetId: input.packageId }),
    paySubscription: async (input: { accountId: string; planId: string; billingInterval: 'month' | 'year'; channel: 'checkout' | 'spt' | 'mpp'; currency?: string; successUrl?: string; cancelUrl?: string; promotionCode?: string; idempotencyKey: string; sharedPaymentToken?: string; paymentCredential?: string; challengeId?: string; userId?: string }) =>
      host.payPurchase({ ...input, kind: 'subscription', targetId: input.planId, billingInterval: input.billingInterval }),
  }
}
