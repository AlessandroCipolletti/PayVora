import { PayvoraError } from './errors.js'
import { isStripeApiVersion, STRIPE_API_VERSION } from './stripe/version.js'

export type PaymentChannel = 'checkout' | 'spt' | 'mpp'
export type StripeMode = 'fake' | 'test' | 'live'
export type BillingInterval = 'month' | 'year'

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
  stripe?: {
    secretKey?: string
    webhookSecret?: string
    businessProfileId?: string
    mode?: StripeMode
    channels?: PaymentChannel[]
    automaticTax?: boolean
    automaticTaxFallback?: boolean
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
    automaticTax: boolean
    automaticTaxFallback: boolean
    fetchImpl: typeof fetch
    requestMetadataTag?: RequestMetadataTag
    apiVersion: string
  }
}

const CHANNELS = new Set<PaymentChannel>(['checkout', 'spt', 'mpp'])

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
  return {
    databaseUrl: input.storage.databaseUrl,
    sqliteDriver,
    currency: (input.currency ?? 'usd').toLowerCase(),
    quoteTtlSeconds: input.quoteTtlSeconds ?? 15 * 60,
    autoMigrate: input.autoMigrate ?? false,
    liveAuthorized: input.liveAuthorized ?? false,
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
    retention: {
      webhookInboxDays: retentionDays(input.retention?.webhookInboxDays, 30, 'retention.webhookInboxDays'),
      publishedOutboxDays: retentionDays(input.retention?.publishedOutboxDays, 30, 'retention.publishedOutboxDays'),
      expiredChallengesDays: retentionDays(input.retention?.expiredChallengesDays, 7, 'retention.expiredChallengesDays'),
      settledReservationsDays: retentionDays(input.retention?.settledReservationsDays, 90, 'retention.settledReservationsDays'),
      batchSize: retentionBatch(input.retention?.batchSize),
      autoPruneInWorker: input.retention?.autoPruneInWorker === true,
    },
    stripe: {
      secretKey: input.stripe?.secretKey,
      webhookSecret: input.stripe?.webhookSecret,
      businessProfileId: input.stripe?.businessProfileId,
      mode,
      channels: asChannels(input.stripe?.channels, mode === 'fake' ? ['checkout'] : input.stripe?.secretKey ? ['checkout'] : []),
      automaticTax: input.stripe?.automaticTax === true,
      automaticTaxFallback: input.stripe?.automaticTaxFallback === true,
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
    verifiedChannels: verified,
    retention: {
      webhookInboxDays: envInt(env.PAYVORA_RETENTION_WEBHOOK_INBOX_DAYS),
      publishedOutboxDays: envInt(env.PAYVORA_RETENTION_PUBLISHED_OUTBOX_DAYS),
      expiredChallengesDays: envInt(env.PAYVORA_RETENTION_EXPIRED_CHALLENGES_DAYS),
      settledReservationsDays: envInt(env.PAYVORA_RETENTION_SETTLED_RESERVATIONS_DAYS),
      batchSize: envInt(env.PAYVORA_RETENTION_BATCH_SIZE),
      autoPruneInWorker: env.PAYVORA_RETENTION_AUTO_PRUNE === 'true',
    },
    stripe: {
      secretKey: env.PAYVORA_STRIPE_SECRET_KEY,
      webhookSecret: env.PAYVORA_STRIPE_WEBHOOK_SECRET,
      businessProfileId: env.PAYVORA_STRIPE_BUSINESS_PROFILE_ID,
      mode,
      channels,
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
  if (env.PAYVORA_LIVE_AUTHORIZED && !['true', 'false'].includes(env.PAYVORA_LIVE_AUTHORIZED)) issues.push('PAYVORA_LIVE_AUTHORIZED must be true or false')
  if (env.PAYVORA_RETENTION_AUTO_PRUNE && !['true', 'false'].includes(env.PAYVORA_RETENTION_AUTO_PRUNE)) issues.push('PAYVORA_RETENTION_AUTO_PRUNE must be true or false')
  const channels = (env.PAYVORA_CHANNELS ?? 'checkout').split(',').map((part) => part.trim()).filter(Boolean)
  for (const channel of channels) {
    if (!CHANNELS.has(channel as PaymentChannel)) issues.push(`Unknown payment channel: ${channel}`)
  }
  if (issues.length) return { ok: false, issues }
  try {
    resolveConfig(configFromEnv(env))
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
      automaticTax: config.stripe.automaticTax,
      automaticTaxFallback: config.stripe.automaticTaxFallback,
      hasSecretKey: Boolean(config.stripe.secretKey),
      hasWebhookSecret: Boolean(config.stripe.webhookSecret),
      hasRequestMetadataTag: Boolean(config.stripe.requestMetadataTag),
      businessProfileId: config.stripe.businessProfileId ?? null,
      apiVersion: config.stripe.apiVersion,
    },
  }
}
