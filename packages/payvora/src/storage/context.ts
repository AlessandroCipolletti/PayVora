import type { PayvoraStore } from './store.js'

const forwardedMethods = [
  'claimJob',
  'getAccount',
  'getAccountAddon',
  'getAddon',
  'getAddonBySlug',
  'getCatalog',
  'getCatalogEntry',
  'getChallenge',
  'getCreditDrip',
  'getCreditReservation',
  'getDiscountByCode',
  'getLedger',
  'getOneTimeBySlug',
  'getPackageBySlug',
  'getPayment',
  'getPlanBySlug',
  'getPurchase',
  'getTrial',
  'getVoucher',
  'getVoucherBatch',
  'getVoucherRedemption',
  'listCreditLots',
  'listPlanOveragePrices',
  'nextCatalogVersion',
  'updateAccount',
  'upsertOneTimeAmount',
  'upsertPackagePrice',
  'upsertPlanTopUp',
  'upsertPriceRow',
] as const satisfies readonly (keyof PayvoraStore)[]

type ForwardedMethod = (typeof forwardedMethods)[number]

export interface StoreContext extends Pick<PayvoraStore, ForwardedMethod | 'db' | 'reportAmount'> {
  readonly clock: () => Date
  iso(): string
}

export function createStoreContext(input: {
  store: PayvoraStore
  clock: () => Date
  iso: () => string
}): StoreContext {
  const { store, clock, iso } = input
  const context = {
    db: store.db,
    clock,
    iso,
    get reportAmount() {
      return store.reportAmount
    },
    set reportAmount(value) {
      store.reportAmount = value
    },
  } as StoreContext
  for (const key of forwardedMethods) {
    const method = store[key]
    if (typeof method !== 'function') continue
    ;(context as Record<ForwardedMethod, unknown>)[key] = method.bind(store)
  }
  return context
}
