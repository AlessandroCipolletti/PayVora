import { PayvoraError } from './errors.js'
import { resolveConfiguredFeatures } from './features/configured.js'
import type { FeatureId } from './features/registry.js'
import { isStripeApiVersion, STRIPE_API_VERSION } from './stripe/version.js'

export type PaymentChannel = 'checkout' | 'spt' | 'mpp'
export type StripeMode = 'fake' | 'test' | 'live'
export type BillingInterval = 'month' | 'year'
export type TaxMode = 'off' | 'stripe_tax'
export type TaxBehavior = 'inclusive' | 'exclusive'
export type TaxOnError = 'fail' | 'charge_untaxed'
export type PublicUsageVersion = 'major' | 'exact' | 'none'

const TAX_CODE = /^txcd_[0-9]+$/

export interface TaxConfigInput {
  mode?: TaxMode
  defaultTaxBehavior?: TaxBehavior | null
  defaultTaxCode?: string | null
  billingAddressCollection?: 'auto' | 'required'
  collectTaxIds?: boolean
  onCalculationError?: TaxOnError
}

export interface ResolvedTax {
  mode: TaxMode
  defaultTaxBehavior: TaxBehavior | null
  defaultTaxCode: string | null
  billingAddressCollection: 'auto' | 'required'
  collectTaxIds: boolean
  onCalculationError: TaxOnError
}

export interface LockAdapter {
  withLock<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T>
}

export type WebhookVerifier = (input: { rawBody: string; signature: string; secret?: string; nowMs: number }) => void | Promise<void>
export type RequestMetadataTag = Record<string, string> | (() => Record<string, string> | undefined)

export interface PayvoraConfigInput {
  storage: { databaseUrl: string; sqlite?: 'better-sqlite3' | 'node:sqlite' }
  currency?: string
  quoteTtlSeconds?: number
  autoMigrate?: boolean
  liveAuthorized?: boolean
  publicUsageEndpoint?: { enabled?: boolean; version?: PublicUsageVersion }
  verifiedChannels?: PaymentChannel[]
  now?: () => Date
  lock?: LockAdapter
  blockDebitWhenPastDue?: boolean
  blockDebitWhenPaused?: boolean
  creditThresholdPercents?: number[]
  reportingCurrency?: string
  fxRateProvider?: (from: string, to: string, date: string) => number | null
  creditClawback?: 'none' | 'unspent_bonus_only' | 'unspent_full'
  allowNegativeCreditBalance?: boolean
  blockDebitWhenInDebt?: boolean
  webhookVerifier?: WebhookVerifier
  beforeStartTrial?: (input: { accountId: string; cardFingerprint: string | null; cardFunding: string | null; paymentMethodId: string }) => void | Promise<void>
  trialFailedCardCap?: number
  retention?: {
    webhookInboxDays?: number
    publishedOutboxDays?: number
    expiredChallengesDays?: number
    settledReservationsDays?: number
    batchSize?: number
    autoPruneInWorker?: boolean
  }
  features?: string | readonly string[]
  /** Null means the env var was already checked and is absent. Omit to read process.env. */
  featureEnv?: string | null
  stripe?: {
    secretKey?: string
    webhookSecret?: string
    businessProfileId?: string
    mode?: StripeMode
    channels?: PaymentChannel[]
    automaticTax?: boolean
    automaticTaxFallback?: boolean
    tax?: TaxConfigInput
    fetchImpl?: typeof fetch
    requestMetadataTag?: RequestMetadataTag
    apiVersion?: string
  }
}

export interface ResolvedConfig {
  databaseUrl: string
  sqliteDriver?: 'better-sqlite3' | 'node:sqlite'
  currency: string
  quoteTtlSeconds: number
  autoMigrate: boolean
  liveAuthorized: boolean
  publicUsageEndpoint: { enabled: boolean; version: PublicUsageVersion }
  verifiedChannels: PaymentChannel[]
  now: () => Date
  lock?: LockAdapter
  blockDebitWhenPastDue: boolean
  blockDebitWhenPaused: boolean
  creditThresholdPercents: number[]
  reportingCurrency: string | null
  fxRateProvider?: (from: string, to: string, date: string) => number | null
  creditClawback: 'none' | 'unspent_bonus_only' | 'unspent_full'
  allowNegativeCreditBalance: boolean
  blockDebitWhenInDebt: boolean
  webhookVerifier?: WebhookVerifier
  beforeStartTrial?: (input: { accountId: string; cardFingerprint: string | null; cardFunding: string | null; paymentMethodId: string }) => void | Promise<void>
  trialFailedCardCap: number
  features: readonly FeatureId[]
  retention: {
    webhookInboxDays: number
    publishedOutboxDays: number
    expiredChallengesDays: number
    settledReservationsDays: number
    batchSize: number
    autoPruneInWorker: boolean
  }
  stripe: {
    secretKey?: string
    webhookSecret?: string
    businessProfileId?: string
    mode: StripeMode
    channels: PaymentChannel[]
    tax: ResolvedTax
    fetchImpl: typeof fetch
    requestMetadataTag?: RequestMetadataTag
    apiVersion: string
  }
}

const CHANNELS = new Set<PaymentChannel>(['checkout', 'spt', 'mpp'])

function resolvePublicUsage(input: PayvoraConfigInput['publicUsageEndpoint']): ResolvedConfig['publicUsageEndpoint'] {
  const version = input?.version ?? 'major'
  if (version !== 'major' && version !== 'exact' && version !== 'none') {
    throw new PayvoraError('INVALID_CONFIG', { field: 'publicUsageEndpoint.version' }, 'publicUsageEndpoint.version must be major, exact, or none')
  }
  return { enabled: input?.enabled === true, version }
}

function clampCardCap(value: number | undefined): number {
  if (value == null) return 3
  if (!Number.isSafeInteger(value) || value < 1 || value > 20) {
    throw new PayvoraError('INVALID_INPUT', { field: 'trialFailedCardCap' })
  }
  return value
}

function retentionDays(value: number | undefined, fallback: number, field: string): number {
  if (value == null) return fallback
  if (!Number.isSafeInteger(value) || value < 1) throw new PayvoraError('INVALID_INPUT', { field })
  return value
}

function retentionBatch(value: number | undefined): number {
  if (value == null) return 1000
  if (!Number.isSafeInteger(value) || value < 1) throw new PayvoraError('INVALID_INPUT', { field: 'retention.batchSize' })
  return Math.min(value, 100_000)
}

function asChannels(values: string[] | PaymentChannel[] | undefined, fallback: PaymentChannel[]): PaymentChannel[] {
  if (!values) return fallback
  const channels: PaymentChannel[] = []
  for (const value of values) {
    if (!CHANNELS.has(value as PaymentChannel)) {
      throw new PayvoraError('INVALID_INPUT', { field: 'channels', value }, `Unknown payment channel: ${value}`)
    }
    channels.push(value as PaymentChannel)
  }
  return channels
}

function rejectRetiredTaxKeys(stripe: PayvoraConfigInput['stripe']): void {
  if (stripe?.automaticTax === undefined && stripe?.automaticTaxFallback === undefined) {
    return
  }
  throw new PayvoraError(
    'INVALID_CONFIG',
    { field: 'stripe.tax' },
    'stripe.automaticTax and stripe.automaticTaxFallback were removed. Set stripe.tax.mode to stripe_tax when automaticTax was true, and stripe.tax.onCalculationError to charge_untaxed when automaticTaxFallback was true. stripe.tax.mode stripe_tax requires stripe.tax.defaultTaxBehavior.',
  )
}

function resolveTax(stripe: PayvoraConfigInput['stripe']): ResolvedTax {
  rejectRetiredTaxKeys(stripe)
  const tax = stripe?.tax
  const mode = tax?.mode ?? 'off'
  if (mode !== 'off' && mode !== 'stripe_tax') {
    throw new PayvoraError('INVALID_CONFIG', { field: 'stripe.tax.mode' }, 'stripe.tax.mode must be off or stripe_tax.')
  }
  if (mode === 'stripe_tax' && tax?.defaultTaxBehavior !== 'inclusive' && tax?.defaultTaxBehavior !== 'exclusive') {
    throw new PayvoraError('INVALID_CONFIG', { field: 'stripe.tax.defaultTaxBehavior' }, 'stripe.tax.mode stripe_tax requires stripe.tax.defaultTaxBehavior.')
  }
  if (tax?.defaultTaxCode != null && !TAX_CODE.test(tax.defaultTaxCode)) {
    throw new PayvoraError('INVALID_CONFIG', { field: 'stripe.tax.defaultTaxCode' }, 'stripe.tax.defaultTaxCode must match txcd_ followed by digits.')
  }
  const billingAddressCollection = tax?.billingAddressCollection ?? 'required'
  if (billingAddressCollection !== 'auto' && billingAddressCollection !== 'required') {
    throw new PayvoraError('INVALID_CONFIG', { field: 'stripe.tax.billingAddressCollection' }, 'stripe.tax.billingAddressCollection must be auto or required.')
  }
  const onCalculationError = tax?.onCalculationError ?? 'fail'
  if (onCalculationError !== 'fail' && onCalculationError !== 'charge_untaxed') {
    throw new PayvoraError('INVALID_CONFIG', { field: 'stripe.tax.onCalculationError' }, 'stripe.tax.onCalculationError must be fail or charge_untaxed.')
  }
  return {
    mode,
    defaultTaxBehavior: mode === 'stripe_tax' ? tax!.defaultTaxBehavior! : tax?.defaultTaxBehavior ?? null,
    defaultTaxCode: tax?.defaultTaxCode ?? null,
    billingAddressCollection,
    collectTaxIds: tax?.collectTaxIds !== false,
    onCalculationError,
  }
}

function taxFromEnv(env: NodeJS.ProcessEnv): TaxConfigInput | undefined {
  if (env.PAYVORA_TAX_MODE === undefined && env.PAYVORA_TAX_BEHAVIOR === undefined && env.PAYVORA_TAX_CODE === undefined && env.PAYVORA_TAX_ON_ERROR === undefined) {
    return undefined
  }
  const mode = env.PAYVORA_TAX_MODE
  const behavior = env.PAYVORA_TAX_BEHAVIOR
  const onError = env.PAYVORA_TAX_ON_ERROR
  return {
    ...(mode === 'off' || mode === 'stripe_tax' ? { mode } : mode !== undefined ? { mode: mode as TaxMode } : {}),
    ...(behavior === 'inclusive' || behavior === 'exclusive' ? { defaultTaxBehavior: behavior } : behavior !== undefined ? { defaultTaxBehavior: behavior as TaxBehavior } : {}),
    ...(env.PAYVORA_TAX_CODE ? { defaultTaxCode: env.PAYVORA_TAX_CODE } : {}),
    ...(onError === 'fail' || onError === 'charge_untaxed' ? { onCalculationError: onError } : onError !== undefined ? { onCalculationError: onError as TaxOnError } : {}),
  }
}

export function effectiveTaxBehavior(tax: ResolvedTax, override?: string | null): TaxBehavior | undefined {
  if (tax.mode !== 'stripe_tax') {
    return undefined
  }
  if (override === 'inclusive' || override === 'exclusive') {
    return override
  }
  return tax.defaultTaxBehavior ?? undefined
}

export function effectiveTaxCode(tax: ResolvedTax, override?: string | null): string | undefined {
  if (tax.mode !== 'stripe_tax') {
    return undefined
  }
  return override || tax.defaultTaxCode || undefined
}

export function resolveConfig(input: PayvoraConfigInput): ResolvedConfig {
  if (!input.storage?.databaseUrl) {
    throw new PayvoraError('INVALID_INPUT', { field: 'storage.databaseUrl' }, 'storage.databaseUrl is required')
  }
  const sqliteDriver = input.storage.sqlite
  if (sqliteDriver !== undefined && sqliteDriver !== 'better-sqlite3' && sqliteDriver !== 'node:sqlite') {
    throw new PayvoraError('INVALID_INPUT', { field: 'storage.sqlite' })
  }
  const mode = input.stripe?.mode ?? (input.stripe?.secretKey?.startsWith('sk_live') ? 'live' : input.stripe?.secretKey ? 'test' : 'fake')
  const apiVersion = input.stripe?.apiVersion ?? STRIPE_API_VERSION
  if (!isStripeApiVersion(apiVersion)) {
    throw new PayvoraError('INVALID_INPUT', { field: 'stripe.apiVersion' })
  }
  const tax = resolveTax(input.stripe)
  const channels = asChannels(input.stripe?.channels, mode === 'fake' ? ['checkout'] : input.stripe?.secretKey ? ['checkout'] : [])
  const retention = {
    webhookInboxDays: retentionDays(input.retention?.webhookInboxDays, 30, 'retention.webhookInboxDays'),
    publishedOutboxDays: retentionDays(input.retention?.publishedOutboxDays, 30, 'retention.publishedOutboxDays'),
    expiredChallengesDays: retentionDays(input.retention?.expiredChallengesDays, 7, 'retention.expiredChallengesDays'),
    settledReservationsDays: retentionDays(input.retention?.settledReservationsDays, 90, 'retention.settledReservationsDays'),
    batchSize: retentionBatch(input.retention?.batchSize),
    autoPruneInWorker: input.retention?.autoPruneInWorker === true,
  }
  const envFeatures = input.featureEnv === undefined ? process.env.PAYVORA_FEATURES : input.featureEnv
  const features = resolveConfiguredFeatures({ code: input.features, env: envFeatures })
  const machine = channels.filter((channel) => channel === 'spt' || channel === 'mpp')
  if (machine.length > 0 && !features.includes('agent-payments')) {
    const named = machine.map((channel) => `"${channel}"`).join(' and ')
    throw new PayvoraError(
      'INVALID_CONFIG',
      { field: 'stripe.channels', feature: 'agent-payments', channels: machine },
      `Channel ${named} requires "agent-payments". Add 'agent-payments' to features.`,
    )
  }
  if (input.allowNegativeCreditBalance === true && !features.includes('credit-debt')) {
    throw new PayvoraError(
      'INVALID_CONFIG',
      { field: 'allowNegativeCreditBalance', feature: 'credit-debt' },
      `allowNegativeCreditBalance requires "credit-debt". Add 'credit-debt' to features.`,
    )
  }
  return {
    databaseUrl: input.storage.databaseUrl,
    sqliteDriver,
    currency: (input.currency ?? 'usd').toLowerCase(),
    quoteTtlSeconds: input.quoteTtlSeconds ?? 15 * 60,
    autoMigrate: input.autoMigrate ?? false,
    liveAuthorized: input.liveAuthorized ?? false,
    publicUsageEndpoint: resolvePublicUsage(input.publicUsageEndpoint),
    verifiedChannels: input.verifiedChannels ?? [],
    now: input.now ?? (() => new Date()),
    lock: input.lock,
    blockDebitWhenPastDue: input.blockDebitWhenPastDue ?? true,
    blockDebitWhenPaused: input.blockDebitWhenPaused ?? true,
    creditThresholdPercents: (input.creditThresholdPercents ?? [70, 80, 90, 100]).filter((value) => Number.isSafeInteger(value) && value > 0 && value <= 100),
    reportingCurrency: input.reportingCurrency ? input.reportingCurrency.toLowerCase() : null,
    fxRateProvider: input.fxRateProvider,
    creditClawback: input.creditClawback === 'unspent_bonus_only' || input.creditClawback === 'unspent_full' ? input.creditClawback : 'none',
    allowNegativeCreditBalance: input.allowNegativeCreditBalance === true,
    blockDebitWhenInDebt: input.blockDebitWhenInDebt !== false,
    webhookVerifier: input.webhookVerifier,
    beforeStartTrial: input.beforeStartTrial,
    trialFailedCardCap: clampCardCap(input.trialFailedCardCap),
    features,
    retention,
    stripe: {
      secretKey: input.stripe?.secretKey,
      webhookSecret: input.stripe?.webhookSecret,
      businessProfileId: input.stripe?.businessProfileId,
      mode,
      channels,
      tax,
      fetchImpl: input.stripe?.fetchImpl ?? fetch,
      requestMetadataTag: input.stripe?.requestMetadataTag,
      apiVersion,
    },
  }
}

export function configFromEnv(env: NodeJS.ProcessEnv = process.env): PayvoraConfigInput {
  const databaseUrl = env.PAYVORA_DATABASE_URL
  if (!databaseUrl) {
    throw new PayvoraError('INVALID_INPUT', { field: 'PAYVORA_DATABASE_URL' }, 'PAYVORA_DATABASE_URL is required')
  }
  const mode = env.PAYVORA_STRIPE_MODE === 'fake' || env.PAYVORA_STRIPE_MODE === 'live' || env.PAYVORA_STRIPE_MODE === 'test'
    ? env.PAYVORA_STRIPE_MODE
    : undefined
  const channels = (env.PAYVORA_CHANNELS ?? 'checkout')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean) as PaymentChannel[]
  const verified = (env.PAYVORA_VERIFIED_CHANNELS ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean) as PaymentChannel[]
  return {
    storage: { databaseUrl },
    currency: env.PAYVORA_CURRENCY ?? 'usd',
    liveAuthorized: env.PAYVORA_LIVE_AUTHORIZED === 'true',
    publicUsageEndpoint: {
      enabled: env.PAYVORA_PUBLIC_USAGE_ENDPOINT === 'true',
      ...(env.PAYVORA_PUBLIC_USAGE_VERSION !== undefined ? { version: env.PAYVORA_PUBLIC_USAGE_VERSION as PublicUsageVersion } : {}),
    },
    verifiedChannels: verified,
    retention: {
      webhookInboxDays: envInt(env.PAYVORA_RETENTION_WEBHOOK_INBOX_DAYS),
      publishedOutboxDays: envInt(env.PAYVORA_RETENTION_PUBLISHED_OUTBOX_DAYS),
      expiredChallengesDays: envInt(env.PAYVORA_RETENTION_EXPIRED_CHALLENGES_DAYS),
      settledReservationsDays: envInt(env.PAYVORA_RETENTION_SETTLED_RESERVATIONS_DAYS),
      batchSize: envInt(env.PAYVORA_RETENTION_BATCH_SIZE),
      autoPruneInWorker: env.PAYVORA_RETENTION_AUTO_PRUNE === 'true',
    },
    featureEnv: env.PAYVORA_FEATURES?.trim() ? env.PAYVORA_FEATURES : null,
    stripe: {
      secretKey: env.PAYVORA_STRIPE_SECRET_KEY,
      webhookSecret: env.PAYVORA_STRIPE_WEBHOOK_SECRET,
      businessProfileId: env.PAYVORA_STRIPE_BUSINESS_PROFILE_ID,
      mode,
      channels,
      tax: taxFromEnv(env),
      ...(env.PAYVORA_STRIPE_API_VERSION !== undefined ? { apiVersion: env.PAYVORA_STRIPE_API_VERSION } : {}),
    },
  }
}

function envInt(value: string | undefined): number | undefined {
  if (value == null || value === '') return undefined
  return Number(value)
}

export function validateConfigEnv(env: NodeJS.ProcessEnv = process.env): { ok: boolean; issues: string[] } {
  const issues: string[] = []
  if (!env.PAYVORA_DATABASE_URL) issues.push('PAYVORA_DATABASE_URL is required')
  if (env.PAYVORA_CURRENCY && !/^[A-Za-z]{3}$/.test(env.PAYVORA_CURRENCY)) issues.push('PAYVORA_CURRENCY must be a 3-letter code')
  if (env.PAYVORA_STRIPE_MODE && !['fake', 'test', 'live'].includes(env.PAYVORA_STRIPE_MODE)) issues.push('PAYVORA_STRIPE_MODE must be fake, test, or live')
  if (env.PAYVORA_STRIPE_API_VERSION !== undefined && !isStripeApiVersion(env.PAYVORA_STRIPE_API_VERSION)) issues.push('PAYVORA_STRIPE_API_VERSION must be YYYY-MM-DD.lettername and must not be a preview')
  if (env.PAYVORA_TAX_MODE !== undefined && env.PAYVORA_TAX_MODE !== 'off' && env.PAYVORA_TAX_MODE !== 'stripe_tax') issues.push('PAYVORA_TAX_MODE must be off or stripe_tax')
  if (env.PAYVORA_TAX_BEHAVIOR !== undefined && env.PAYVORA_TAX_BEHAVIOR !== 'inclusive' && env.PAYVORA_TAX_BEHAVIOR !== 'exclusive') issues.push('PAYVORA_TAX_BEHAVIOR must be inclusive or exclusive')
  if (env.PAYVORA_TAX_CODE !== undefined && env.PAYVORA_TAX_CODE !== '' && !TAX_CODE.test(env.PAYVORA_TAX_CODE)) issues.push('PAYVORA_TAX_CODE must match txcd_ followed by digits')
  if (env.PAYVORA_TAX_ON_ERROR !== undefined && env.PAYVORA_TAX_ON_ERROR !== 'fail' && env.PAYVORA_TAX_ON_ERROR !== 'charge_untaxed') issues.push('PAYVORA_TAX_ON_ERROR must be fail or charge_untaxed')
  if (env.PAYVORA_LIVE_AUTHORIZED && !['true', 'false'].includes(env.PAYVORA_LIVE_AUTHORIZED)) issues.push('PAYVORA_LIVE_AUTHORIZED must be true or false')
  if (env.PAYVORA_PUBLIC_USAGE_ENDPOINT && !['true', 'false'].includes(env.PAYVORA_PUBLIC_USAGE_ENDPOINT)) issues.push('PAYVORA_PUBLIC_USAGE_ENDPOINT must be true or false')
  if (env.PAYVORA_PUBLIC_USAGE_VERSION !== undefined && env.PAYVORA_PUBLIC_USAGE_VERSION !== 'major' && env.PAYVORA_PUBLIC_USAGE_VERSION !== 'exact' && env.PAYVORA_PUBLIC_USAGE_VERSION !== 'none') issues.push('PAYVORA_PUBLIC_USAGE_VERSION must be major, exact, or none')
  if (env.PAYVORA_RETENTION_AUTO_PRUNE && !['true', 'false'].includes(env.PAYVORA_RETENTION_AUTO_PRUNE)) issues.push('PAYVORA_RETENTION_AUTO_PRUNE must be true or false')
  const channels = (env.PAYVORA_CHANNELS ?? 'checkout').split(',').map((part) => part.trim()).filter(Boolean)
  for (const channel of channels) {
    if (!CHANNELS.has(channel as PaymentChannel)) issues.push(`Unknown payment channel: ${channel}`)
  }
  if (env.PAYVORA_FEATURES?.trim()) {
    try {
      resolveConfiguredFeatures({ env: env.PAYVORA_FEATURES })
    } catch (error) {
      issues.push(error instanceof Error ? error.message : 'PAYVORA_FEATURES is invalid')
    }
  }
  if (issues.length) return { ok: false, issues }
  try {
    const input = configFromEnv(env)
    if (!env.PAYVORA_FEATURES?.trim()) {
      input.features = 'all'
      input.featureEnv = null
    }
    resolveConfig(input)
    return { ok: true, issues: [] }
  } catch (error) {
    return { ok: false, issues: [error instanceof Error ? error.message : 'Invalid config'] }
  }
}

export function redactConfig(config: ResolvedConfig): Record<string, unknown> {
  return {
    databaseUrl: config.databaseUrl.startsWith('sqlite:') ? config.databaseUrl : 'redacted',
    currency: config.currency,
    quoteTtlSeconds: config.quoteTtlSeconds,
    autoMigrate: config.autoMigrate,
    liveAuthorized: config.liveAuthorized,
    publicUsageEndpoint: config.publicUsageEndpoint,
    verifiedChannels: config.verifiedChannels,
    reportingCurrency: config.reportingCurrency,
    creditClawback: config.creditClawback,
    allowNegativeCreditBalance: config.allowNegativeCreditBalance,
    blockDebitWhenInDebt: config.blockDebitWhenInDebt,
    retention: config.retention,
    hasFxRateProvider: Boolean(config.fxRateProvider),
    stripe: {
      mode: config.stripe.mode,
      channels: config.stripe.channels,
      tax: config.stripe.tax,
      hasSecretKey: Boolean(config.stripe.secretKey),
      hasWebhookSecret: Boolean(config.stripe.webhookSecret),
      hasRequestMetadataTag: Boolean(config.stripe.requestMetadataTag),
      businessProfileId: config.stripe.businessProfileId ?? null,
      apiVersion: config.stripe.apiVersion,
    },
  }
}
