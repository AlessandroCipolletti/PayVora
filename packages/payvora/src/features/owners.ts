import type { FeatureId } from './registry.js'

export type MethodOwner = FeatureId | 'core'

export const NAMESPACE_FEATURE = {
  catalog: 'catalog',
  credits: 'credits',
  subscriptions: 'subscriptions',
  trials: 'trials',
  purchases: 'account-purchases',
  discounts: 'discounts',
  orders: 'guest-orders',
  quotes: 'guest-orders',
  fulfillment: 'guest-orders',
  portal: 'subscriptions',
  services: 'guest-orders',
  events: 'core',
  outbox: 'core',
  vouchers: 'vouchers',
  catalogs: 'catalog-versions',
  buyer: 'guest-orders',
  accounts: 'core',
  admin: 'core',
  webhooks: 'core',
  discovery: 'core',
  maintenance: 'core',
  invoices: 'core',
  checkout: 'subscriptions',
  payvora: 'core',
  server: 'core',
  http: 'core',
  mcp: 'guest-orders',
  testing: 'core',
  manifest: 'core',
  stripe: 'core',
} as const satisfies Record<string, MethodOwner>

export const METHOD_OWNERS = {
  catalog: {
    upsertPlanOveragePrice: 'metered-overage',
    upsertPlanTopUp: 'auto-top-up',
    upsertAddon: 'addons',
    listAddons: 'addons',
    syncAddon: 'addons',
  },
  catalogs: {
    termsFor: 'core',
    metadataFor: 'core',
    perPeriodCredits: 'core',
  },
  accounts: {
    updateSettings: 'subscriptions',
    setSpendingLimit: 'credits',
    getSpendingLimitUsage: 'credits',
    expireDueManualPlans: 'custom-contracts',
  },
  credits: {
    reserve: 'credit-reservations',
    capture: 'credit-reservations',
    release: 'credit-reservations',
    expireDueReservations: 'credit-reservations',
    processDueDrips: 'credit-drips',
    tryDebitWithAutoTopUp: 'auto-top-up',
  },
  checkout: {
    createSubscription: 'subscriptions',
    createCreditPackage: 'account-purchases',
    createOneTime: 'account-purchases',
  },
  subscriptions: {
    updateSeats: 'seats',
    attachAddon: 'addons',
    updateAddonQuantity: 'addons',
    detachAddon: 'addons',
  },
  portal: {
    createSession: 'subscriptions',
  },
  admin: {
    grantCredits: 'credits',
    adjustCredits: 'credits',
    createCustomContract: 'custom-contracts',
    assignManualPlan: 'custom-contracts',
    updateManualPlanExpiry: 'custom-contracts',
    changePlan: 'subscriptions',
    clearPastDue: 'subscriptions',
    forgiveCreditDebt: 'credit-debt',
    vouchers: 'vouchers',
  },
  orders: {
    paySpt: 'agent-payments',
    payMpp: 'agent-payments',
  },
  buyer: {
    paySpt: 'agent-payments',
    payMpp: 'agent-payments',
    payCreditPackage: 'account-purchases',
    paySubscription: 'account-purchases',
    listPlans: 'catalog',
    listCreditPackages: 'catalog',
    listOneTimePrices: 'catalog',
    getAccount: 'core',
    paymentCapabilities: 'core',
  },
  payvora: {
    registerService: 'guest-orders',
  },
  server: {
    defineService: 'guest-orders',
    seedStarterCatalog: 'catalog',
  },
} as const satisfies Record<string, Record<string, MethodOwner>>

export const BARE_OWNERS = {
  defineService: 'guest-orders',
  seedStarterCatalog: 'catalog',
  createBuyer: 'guest-orders',
  createMcpServer: 'guest-orders',
  serveMcp: 'guest-orders',
} as const satisfies Record<string, MethodOwner>

export function methodOwner(qualified: string): MethodOwner {
  const dot = qualified.indexOf('.')
  if (dot === -1) {
    if (Object.prototype.hasOwnProperty.call(BARE_OWNERS, qualified)) {
      return BARE_OWNERS[qualified as keyof typeof BARE_OWNERS]
    }
    if (Object.prototype.hasOwnProperty.call(NAMESPACE_FEATURE, qualified)) {
      return NAMESPACE_FEATURE[qualified as keyof typeof NAMESPACE_FEATURE]
    }
    return 'core'
  }
  const namespace = qualified.slice(0, dot)
  const method = qualified.slice(dot + 1)
  const group = METHOD_OWNERS[namespace as keyof typeof METHOD_OWNERS]
  if (group && Object.prototype.hasOwnProperty.call(group, method)) {
    return group[method as keyof typeof group]
  }
  if (Object.prototype.hasOwnProperty.call(NAMESPACE_FEATURE, namespace)) {
    return NAMESPACE_FEATURE[namespace as keyof typeof NAMESPACE_FEATURE]
  }
  return 'core'
}
