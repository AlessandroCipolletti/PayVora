import { createBuyer, type BuyerClient } from '../dist/buyer/index.js'
import { createPayvora, seedStarterCatalog } from '../dist/server/index.js'
import type { Payvora, PayvoraClient } from '../dist/server/index.js'

type Assert<T extends true> = T

type Saas = PayvoraClient<'saas'>
type SaasSubscriptions = Assert<'subscriptions' extends keyof Saas ? true : false>
type SaasNoTrials = Assert<'trials' extends keyof Saas ? false : true>
type SaasNoVouchers = Assert<'vouchers' extends keyof Saas ? false : true>
type SaasNoOrders = Assert<'orders' extends keyof Saas ? false : true>
type SaasNoAddon = Assert<'upsertAddon' extends keyof Saas['catalog'] ? false : true>
type CreditsOnly = PayvoraClient<'credits-only'>
type CreditsDebit = Assert<'tryDebit' extends keyof CreditsOnly['credits'] ? true : false>
type CreditsNoReserve = Assert<'reserve' extends keyof CreditsOnly['credits'] ? false : true>
type WithTrials = PayvoraClient<'saas,trials'>
type HasTrials = Assert<'trials' extends keyof WithTrials ? true : false>
type Added = PayvoraClient<readonly ['saas', 'trials']>
type AddedTrials = Assert<'trials' extends keyof Added ? true : false>
type BadTrials = PayvoraClient<'trials'>
type TrialsError = Assert<BadTrials extends { readonly __payvoraFeatureError: string } ? true : false>
type Wide = PayvoraClient<string>
type WideClient = Assert<Wide extends Payvora ? true : false>
type PaidBuyer = BuyerClient<'paid-api'>
type BuyerCheckout = Assert<'payCheckout' extends keyof PaidBuyer ? true : false>
type BuyerNoSubscription = Assert<'paySubscription' extends keyof PaidBuyer ? false : true>
type Config = { storage: { databaseUrl: string } }
type OpenedSaas = ReturnType<typeof createPayvora<Config & { features: 'saas' }>>
type OpenedNoTrials = Assert<'trials' extends keyof OpenedSaas ? false : true>
type OpenedComma = ReturnType<typeof createPayvora<Config & { features: 'saas,trials' }>>
type OpenedHasTrials = Assert<'trials' extends keyof OpenedComma ? true : false>
type OpenedArray = ReturnType<typeof createPayvora<Config & { features: readonly ['saas', 'trials'] }>>
type OpenedArrayTrials = Assert<'trials' extends keyof OpenedArray ? true : false>
type OpenedBad = ReturnType<typeof createPayvora<Config & { features: 'trials' }>>
type OpenedBadError = Assert<OpenedBad extends { readonly __payvoraFeatureError: string } ? true : false>
type OpenedWide = ReturnType<typeof createPayvora<Config & { features: string }>>
type OpenedWideClient = Assert<OpenedWide extends Payvora ? true : false>
type OpenedUnset = ReturnType<typeof createPayvora<Config>>
type OpenedUnsetClient = Assert<OpenedUnset extends Payvora ? true : false>

export function openSaas() {
  return createPayvora({
    storage: { databaseUrl: 'sqlite::memory:' },
    features: 'saas',
    featureEnv: null,
    stripe: { mode: 'fake' },
  })
}
type ValueNoTrials = Assert<'trials' extends keyof ReturnType<typeof openSaas> ? false : true>

export function openMany() {
  return createPayvora({
    storage: { databaseUrl: 'sqlite::memory:' },
    features: 'saas-credits,trials,vouchers',
    featureEnv: null,
    stripe: { mode: 'fake' },
  })
}
type ValueMany = ReturnType<typeof openMany>
type ValueManyTrials = Assert<'trials' extends keyof ValueMany ? true : false>
type ValueManyVouchers = Assert<'vouchers' extends keyof ValueMany ? true : false>
type ValueManyNoOrders = Assert<'orders' extends keyof ValueMany ? false : true>

export function openPair() {
  return createPayvora({
    storage: { databaseUrl: 'sqlite::memory:' },
    features: ['credits', 'vouchers'] as const,
    featureEnv: null,
    stripe: { mode: 'fake' },
  })
}
type ValuePair = ReturnType<typeof openPair>
type ValuePairVouchers = Assert<'vouchers' extends keyof ValuePair ? true : false>
type ValuePairNoSubscriptions = Assert<'subscriptions' extends keyof ValuePair ? false : true>

export function openBad() {
  return createPayvora({
    storage: { databaseUrl: 'sqlite::memory:' },
    features: ['trials'] as const,
    featureEnv: null,
    stripe: { mode: 'fake' },
  })
}
type ValueBadError = Assert<ReturnType<typeof openBad> extends { readonly __payvoraFeatureError: string } ? true : false>

export function openWide() {
  const features: string = 'saas'
  return createPayvora({
    storage: { databaseUrl: 'sqlite::memory:' },
    features,
    featureEnv: null,
    stripe: { mode: 'fake' },
  })
}
type ValueWideClient = Assert<ReturnType<typeof openWide> extends Payvora ? true : false>

export function openBuyer() {
  return createBuyer({ baseUrl: 'https://pay.example', features: 'paid-api' })
}
type ValueBuyerCheckout = Assert<'payCheckout' extends keyof ReturnType<typeof openBuyer> ? true : false>
type ValueBuyerNoSubscription = Assert<'paySubscription' extends keyof ReturnType<typeof openBuyer> ? false : true>

type SeedArg = Parameters<typeof seedStarterCatalog>[0]
type PaidCanSeed = Assert<PayvoraClient<'paid-api'> extends SeedArg ? true : false>
type SaasCanSeed = Assert<PayvoraClient<'saas'> extends SeedArg ? true : false>
type CreditsCannotSeed = Assert<PayvoraClient<'credits-only'> extends SeedArg ? false : true>

export const presetClientTypes = true as
  SaasSubscriptions &
  SaasNoTrials &
  SaasNoVouchers &
  SaasNoOrders &
  SaasNoAddon &
  CreditsDebit &
  CreditsNoReserve &
  HasTrials &
  AddedTrials &
  TrialsError &
  WideClient &
  BuyerCheckout &
  BuyerNoSubscription &
  OpenedNoTrials &
  OpenedHasTrials &
  OpenedArrayTrials &
  OpenedBadError &
  OpenedWideClient &
  OpenedUnsetClient &
  ValueNoTrials &
  ValueManyTrials &
  ValueManyVouchers &
  ValueManyNoOrders &
  ValuePairVouchers &
  ValuePairNoSubscriptions &
  ValueBadError &
  ValueWideClient &
  ValueBuyerCheckout &
  ValueBuyerNoSubscription &
  PaidCanSeed &
  SaasCanSeed &
  CreditsCannotSeed
