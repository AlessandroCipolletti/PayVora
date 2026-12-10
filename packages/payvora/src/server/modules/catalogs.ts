import { createHash } from 'node:crypto'
import { effectiveTaxBehavior, effectiveTaxCode } from '../../config.js'
import { PayvoraError } from '../../errors.js'
import { hasFeature } from '../../features/runtime.js'
import type { AccountRow, CatalogEntryRow, CatalogOverage, CatalogPrice, CatalogRow, CatalogTopUp, PlanRow } from '../../storage/store.js'
import type { ModuleHost } from './host.js'

type EntryPrice = Omit<CatalogPrice, 'intervalCount' | 'stripePriceId'> & { intervalCount?: number }

type EntryInput = {
  planId: string
  displayOrder?: number
  visibility?: 'public' | 'private'
  creditsPerPeriod: number
  prices: EntryPrice[]
  overage?: CatalogOverage | null
  topup?: CatalogTopUp | null
  rolloverPolicy?: CatalogEntryRow['rolloverPolicy']
  discountRules?: { codes: string[] } | null
  trialConfig?: { trialPeriodDays?: number } | null
  annualCreditReleaseMode?: 'upfront' | 'monthly_drip'
  taxCode?: string | null
}

export function createCatalogs(host: ModuleHost) {
  return {
    createDraft: (input: { name: string; fromCatalogId?: string; isOverlay?: boolean; overlayStartsAt?: string; overlayEndsAt?: string; metadata?: Record<string, unknown> }) =>
      host.withLock('catalogs', () => createDraft(host, input)),
    upsertEntry: (catalogId: string, input: EntryInput) => host.withLock('catalogs', () => upsertEntry(host, catalogId, input)),
    deleteDraft: (catalogId: string) => host.withLock('catalogs', () => deleteDraft(host, catalogId)),
    publish: (catalogId: string) => host.withLock('catalogs', () => publish(host, catalogId)),
    resolveForAccount: (input: { accountId?: string; cohortCatalogId?: string; now?: Date } = {}) => resolveForAccount(host, input),
    termsFor: (account: Pick<AccountRow, 'accountId' | 'catalogId'>, planId: string, interval: string, currency?: string, cohortCatalogId?: string) => termsFor(host, account, planId, interval, currency, cohortCatalogId),
    metadataFor: (account: Pick<AccountRow, 'catalogId' | 'catalogEntryId'>) => metadataFor(host, account),
    perPeriodCredits: (entryId: string | undefined, plan: Pick<PlanRow, 'id' | 'creditsPerPeriod'>) => perPeriodCredits(host, entryId, plan),
  }
}

async function createDraft(host: ModuleHost, input: { name: string; fromCatalogId?: string; isOverlay?: boolean; overlayStartsAt?: string; overlayEndsAt?: string; metadata?: Record<string, unknown> }) {
  if (!input.name?.trim()) throw new PayvoraError('INVALID_INPUT', { field: 'name' })
  const store = await host.use()
  if (input.isOverlay && (!input.overlayStartsAt || !input.overlayEndsAt || input.overlayStartsAt > input.overlayEndsAt)) {
    throw new PayvoraError('INVALID_INPUT', { field: 'overlayStartsAt' })
  }
  if (input.fromCatalogId) {
    const parent = await store.getCatalog(input.fromCatalogId)
    if (!parent) throw new PayvoraError('CATALOG_NOT_FOUND')
  }
  const catalog = await store.insertCatalog({
    name: input.name.trim(),
    parentCatalogId: input.fromCatalogId ?? null,
    isOverlay: input.isOverlay ?? false,
    overlayStartsAt: input.overlayStartsAt ?? null,
    overlayEndsAt: input.overlayEndsAt ?? null,
    metadata: input.metadata ?? null,
  })
  if (input.fromCatalogId) {
    for (const entry of await store.listCatalogEntries(input.fromCatalogId)) {
      await store.insertCatalogEntry({ ...entry, catalogId: catalog.id, prices: stripPrices(entry.prices), overage: stripOverage(entry.overage), topup: stripTopup(entry.topup) })
    }
  }
  return { catalog: await store.getCatalog(catalog.id), entries: await store.listCatalogEntries(catalog.id) }
}

async function upsertEntry(host: ModuleHost, catalogId: string, input: EntryInput) {
  const store = await host.use()
  const catalog = await store.getCatalog(catalogId)
  if (!catalog) throw new PayvoraError('CATALOG_NOT_FOUND')
  if (catalog.status !== 'draft') throw new PayvoraError('INVALID_INPUT', { field: 'catalogId' }, 'Only a draft catalog can be edited.')
  const plan = (await store.getPlan(input.planId)) ?? (await store.getPlanBySlug(input.planId))
  if (!plan) throw new PayvoraError('PLAN_NOT_FOUND')
  const entry = normalizeEntry(plan, input)
  const existing = (await store.listCatalogEntries(catalog.id)).find((item) => item.planId === plan.id)
  if (existing) {
    await store.updateCatalogEntry(existing.id, { ...entry, configHash: null })
    return store.getCatalogEntry(existing.id)
  }
  return store.insertCatalogEntry({ ...entry, catalogId: catalog.id })
}

async function deleteDraft(host: ModuleHost, catalogId: string) {
  const store = await host.use()
  const catalog = await store.getCatalog(catalogId)
  if (!catalog) throw new PayvoraError('CATALOG_NOT_FOUND')
  if (catalog.status !== 'draft') throw new PayvoraError('INVALID_INPUT', { field: 'catalogId' }, 'Only a draft catalog can be deleted.')
  await store.deleteCatalog(catalog.id)
  return { id: catalog.id, deleted: true }
}

async function publish(host: ModuleHost, catalogId: string) {
  const store = await host.use()
  const catalog = await store.getCatalog(catalogId)
  if (!catalog) throw new PayvoraError('CATALOG_NOT_FOUND')
  if (catalog.status !== 'draft') throw new PayvoraError('INVALID_INPUT', { field: 'catalogId' }, 'Only a draft catalog can be published.')
  const entries = await store.listCatalogEntries(catalog.id)
  if (entries.length === 0) throw new PayvoraError('INVALID_INPUT', { field: 'entries' }, 'Cannot publish an empty catalog.')
  const synced = []
  for (const entry of entries) {
    synced.push(await syncEntry(host, entry))
    if (entry.discountRules?.codes?.length) {
      for (const code of entry.discountRules.codes) {
        const discount = await store.getDiscountByCode(code)
        if (!discount) throw new PayvoraError('DISCOUNT_NOT_FOUND', { code })
        await host.discounts.sync(discount.id)
      }
    }
  }
  const hashed = synced.map((entry) => ({ ...entry, configHash: sha256(commercial(entry)) }))
  const configHash = sha256({ entries: hashed.map(commercial).sort((left, right) => left.planId.localeCompare(right.planId)) })
  const publishedAt = host.config.now().toISOString()
  await store.transaction(async () => {
    for (const entry of hashed) await store.updateCatalogEntry(entry.id, entry)
    if (!catalog.isOverlay) await store.archiveOtherDefaults(catalog.id)
    await store.updateCatalog(catalog.id, { status: 'published', configHash, publishedAt })
  })
  return store.getCatalog(catalog.id)
}

async function resolveForAccount(host: ModuleHost, input: { accountId?: string; cohortCatalogId?: string; now?: Date }) {
  const store = await host.use()
  const nowIso = (input.now ?? host.config.now()).toISOString()
  if (input.cohortCatalogId) {
    const cohort = await store.getCatalog(input.cohortCatalogId)
    if (!cohort) throw new PayvoraError('CATALOG_NOT_FOUND')
    if (cohort.status === 'draft') throw new PayvoraError('INVALID_INPUT', { field: 'cohortCatalogId' }, 'A cohort catalog must be published.')
    return { source: 'cohort' as const, catalog: cohort, entries: await store.listCatalogEntries(cohort.id) }
  }
  const overlay = await store.activeOverlay(nowIso)
  if (overlay) return { source: 'overlay' as const, catalog: overlay, entries: await store.listCatalogEntries(overlay.id) }
  if (input.accountId) {
    const account = await store.getAccount(input.accountId)
    if (account?.catalogId) {
      const bound = await store.getCatalog(account.catalogId)
      if (bound) return { source: 'bound' as const, catalog: bound, entries: await store.listCatalogEntries(bound.id) }
    }
  }
  const published = await store.publishedDefault()
  if (published) return { source: 'default' as const, catalog: published, entries: await store.listCatalogEntries(published.id) }
  const entries = []
  for (const plan of await store.listPlans()) {
    if (!plan.isActive || plan.visibility !== 'public') continue
    const prices = await store.listPrices(plan.id)
    entries.push({
      id: `plan:${plan.id}`,
      catalogId: '',
      planId: plan.id,
      displayOrder: plan.displayOrder,
      visibility: plan.visibility,
      creditsPerPeriod: plan.creditsPerPeriod,
      prices: prices.map((price) => ({ currency: price.currency, interval: price.interval, intervalCount: price.intervalCount, promotionalAmountCents: price.promotionalAmountCents, listAmountCents: price.listAmountCents, stripePriceId: price.stripePriceId })),
      overage: null,
      topup: null,
      rolloverPolicy: plan.rolloverPolicy,
      discountRules: null,
      trialConfig: null,
      configHash: null,
      createdAt: plan.createdAt,
    })
  }
  return { source: 'default' as const, catalog: null, entries }
}

async function termsFor(host: ModuleHost, account: Pick<AccountRow, 'accountId' | 'catalogId'>, planId: string, interval: string, currency?: string, cohortCatalogId?: string) {
  if (!hasFeature(host, 'catalog-versions')) return null
  const store = await host.use()
  const plan = (await store.getPlan(planId)) ?? (await store.getPlanBySlug(planId))
  if (!plan) throw new PayvoraError('PLAN_NOT_FOUND')
  const wanted = (currency ?? plan.currency).toLowerCase()
  const resolved = await resolveForAccount(host, { accountId: account.accountId, cohortCatalogId })
  if (!resolved.catalog) return null
  const entry = resolved.entries.find((item) => item.planId === plan.id)
  if (!entry) throw new PayvoraError('PLAN_NOT_FOUND')
  return priced(resolved.catalog, entry, interval, wanted)
}

async function metadataFor(host: ModuleHost, account: Pick<AccountRow, 'catalogId' | 'catalogEntryId'>): Promise<Record<string, string>> {
  if (!hasFeature(host, 'catalog-versions') || !account.catalogId || !account.catalogEntryId) return {}
  const catalog = await (await host.use()).getCatalog(account.catalogId)
  if (!catalog?.configHash) return {}
  return { catalogId: catalog.id, catalogEntryId: account.catalogEntryId, configHash: catalog.configHash }
}

async function perPeriodCredits(host: ModuleHost, entryId: string | undefined, plan: Pick<PlanRow, 'id' | 'creditsPerPeriod'>): Promise<number> {
  if (!hasFeature(host, 'catalog-versions') || !entryId) return plan.creditsPerPeriod
  const entry = await (await host.use()).getCatalogEntry(entryId)
  if (!entry || entry.planId !== plan.id) return plan.creditsPerPeriod
  return entry.creditsPerPeriod
}

async function syncEntry(host: ModuleHost, entry: CatalogEntryRow): Promise<CatalogEntryRow> {
  const store = await host.use()
  const stripe = host.requireStripe()
  const plan = await store.getPlan(entry.planId)
  if (!plan) throw new PayvoraError('PLAN_NOT_FOUND')
  const product = await stripe.ensureProduct({ name: plan.name, existingId: plan.stripeProductId, metadata: { plan_id: plan.id, slug: plan.slug }, taxCode: effectiveTaxCode(host.config.stripe.tax, entry.taxCode || plan.taxCode) })
  if (product.id !== plan.stripeProductId) await store.markPlanStripe(plan.id, { stripeProductId: product.id })
  const prices: CatalogPrice[] = []
  for (const price of entry.prices) {
    const interval = price.interval === 'year' || price.interval === 'week' || price.interval === 'day' ? price.interval : 'month'
    const created = await stripe.ensureRecurringPrice({
      productId: product.id,
      unitAmount: price.promotionalAmountCents,
      currency: price.currency,
      interval,
      intervalCount: price.intervalCount,
      lookupKey: `${plan.id}:${price.currency}:${interval}:${price.intervalCount}:${price.promotionalAmountCents}`,
      taxBehavior: effectiveTaxBehavior(host.config.stripe.tax, price.taxBehavior),
    })
    prices.push({ ...price, interval, taxBehavior: effectiveTaxBehavior(host.config.stripe.tax, price.taxBehavior) ?? null, stripePriceId: created.id })
  }
  let overage = entry.overage
  if (overage?.mode === 'metered' && overage.prices?.length) {
    const eventName = plan.stripeMeterEventName ?? `payvora_${plan.slug}_overage`
    const meter = await stripe.ensureMeter({ displayName: `${plan.name} overage`, eventName, existingId: plan.stripeMeterId })
    await store.markPlanMeter(plan.id, meter.id, eventName)
    const overagePrices = []
    for (const price of overage.prices) {
      const interval = price.interval === 'year' ? 'year' : 'month'
      const created = await stripe.ensureMeteredRecurringPrice({
        productId: product.id,
        unitAmount: price.unitAmountMinor,
        currency: price.currency,
        interval,
        meterId: meter.id,
        lookupKey: `${plan.id}:overage:${price.currency}:${interval}:${price.unitAmountMinor}`,
        taxBehavior: effectiveTaxBehavior(host.config.stripe.tax, price.taxBehavior),
      })
      overagePrices.push({ ...price, interval, taxBehavior: effectiveTaxBehavior(host.config.stripe.tax, price.taxBehavior) ?? null, stripePriceId: created.id })
    }
    overage = { ...overage, prices: overagePrices }
  }
  let topup = entry.topup
  if (topup && topup.amountCents > 0) {
    const created = await stripe.ensureOneTimePrice({
      productId: product.id,
      unitAmount: topup.amountCents,
      currency: topup.currency,
      lookupKey: `${plan.id}:topup:${topup.currency}:${topup.amountCents}`,
      taxBehavior: effectiveTaxBehavior(host.config.stripe.tax, topup.taxBehavior),
    })
    topup = { ...topup, taxBehavior: effectiveTaxBehavior(host.config.stripe.tax, topup.taxBehavior) ?? null, stripePriceId: created.id }
  }
  const taxCode = host.config.stripe.tax.mode === 'stripe_tax' ? (entry.taxCode || plan.taxCode || host.config.stripe.tax.defaultTaxCode) : null
  return { ...entry, taxCode, prices, overage, topup }
}

function priced(catalog: CatalogRow, entry: CatalogEntryRow, interval: string, currency: string) {
  const price = entry.prices.find((item) => item.interval === interval && item.currency === currency)
  if (!price?.stripePriceId) throw new PayvoraError('PRICE_NOT_FOUND', { currency, interval })
  return {
    stripePriceId: price.stripePriceId,
    currency,
    creditsPerPeriod: entry.creditsPerPeriod,
    metadata: {
      catalogId: catalog.id,
      catalogEntryId: entry.id,
      configHash: catalog.configHash ?? '',
    },
  }
}

function normalizeEntry(plan: PlanRow, input: EntryInput): Omit<CatalogEntryRow, 'id' | 'catalogId' | 'configHash' | 'createdAt'> {
  if (!Number.isSafeInteger(input.creditsPerPeriod) || input.creditsPerPeriod < 0) throw new PayvoraError('INVALID_AMOUNT', { amount: input.creditsPerPeriod })
  if (input.taxCode != null && !/^txcd_[0-9]+$/.test(input.taxCode)) throw new PayvoraError('INVALID_INPUT', { field: 'taxCode' })
  if (!Array.isArray(input.prices) || input.prices.length === 0) throw new PayvoraError('INVALID_INPUT', { field: 'prices' })
  const prices = input.prices.map((price) => {
    const interval = price.interval
    if (interval !== 'day' && interval !== 'week' && interval !== 'month' && interval !== 'year') throw new PayvoraError('INVALID_INPUT', { field: 'interval' })
    const intervalCount = price.intervalCount ?? 1
    if (!Number.isSafeInteger(intervalCount) || intervalCount < 1 || intervalCount > 365) throw new PayvoraError('INVALID_INPUT', { field: 'intervalCount' })
    if (!Number.isSafeInteger(price.promotionalAmountCents) || price.promotionalAmountCents < 0) throw new PayvoraError('INVALID_AMOUNT', { amount: price.promotionalAmountCents })
    if (!Number.isSafeInteger(price.listAmountCents) || price.listAmountCents < 0) throw new PayvoraError('INVALID_AMOUNT', { amount: price.listAmountCents })
    const taxBehavior = price.taxBehavior ?? null
    if (taxBehavior !== null && taxBehavior !== 'inclusive' && taxBehavior !== 'exclusive') throw new PayvoraError('INVALID_INPUT', { field: 'taxBehavior' })
    return { currency: price.currency.toLowerCase(), interval, intervalCount, promotionalAmountCents: price.promotionalAmountCents, listAmountCents: price.listAmountCents, taxBehavior }
  })
  const visibility = input.visibility ?? plan.visibility
  if (visibility !== 'public' && visibility !== 'private') throw new PayvoraError('INVALID_INPUT', { field: 'visibility' })
  return {
    planId: plan.id,
    displayOrder: input.displayOrder ?? plan.displayOrder,
    visibility,
    creditsPerPeriod: input.creditsPerPeriod,
    prices,
    overage: input.overage ?? null,
    topup: input.topup ? { ...input.topup, currency: input.topup.currency.toLowerCase() } : null,
    rolloverPolicy: input.rolloverPolicy ?? null,
    discountRules: input.discountRules ? { codes: [...input.discountRules.codes].map((code) => code.trim()).filter(Boolean).sort() } : null,
    trialConfig: input.trialConfig ?? null,
    annualCreditReleaseMode: releaseMode(input.annualCreditReleaseMode ?? plan.annualCreditReleaseMode),
    taxCode: input.taxCode === undefined ? null : input.taxCode,
  }
}

function releaseMode(mode: string | undefined): 'upfront' | 'monthly_drip' {
  if (mode === 'monthly_drip') return 'monthly_drip'
  if (mode === undefined || mode === 'upfront') return 'upfront'
  throw new PayvoraError('INVALID_INPUT', { field: 'annualCreditReleaseMode' })
}

function commercial(entry: CatalogEntryRow) {
  return {
    planId: entry.planId,
    displayOrder: entry.displayOrder,
    visibility: entry.visibility,
    creditsPerPeriod: entry.creditsPerPeriod,
    prices: stripPrices(entry.prices).sort((left, right) => `${left.currency}:${left.interval}:${left.intervalCount}`.localeCompare(`${right.currency}:${right.interval}:${right.intervalCount}`)),
    overage: stripOverage(entry.overage),
    topup: stripTopup(entry.topup),
    rolloverPolicy: entry.rolloverPolicy,
    discountRules: entry.discountRules,
    trialConfig: entry.trialConfig,
    annualCreditReleaseMode: entry.annualCreditReleaseMode,
    taxCode: entry.taxCode ?? null,
  }
}

function stripPrices(prices: CatalogPrice[]): CatalogPrice[] {
  return prices.map(({ stripePriceId: _stripePriceId, ...price }) => ({ ...price, taxBehavior: price.taxBehavior ?? null }))
}

function stripOverage(overage: CatalogOverage | null): CatalogOverage | null {
  if (!overage) return null
  return { ...overage, prices: overage.prices?.map(({ stripePriceId: _stripePriceId, ...price }) => ({ ...price, taxBehavior: price.taxBehavior ?? null })) }
}

function stripTopup(topup: CatalogTopUp | null): CatalogTopUp | null {
  if (!topup) return null
  const { stripePriceId: _stripePriceId, ...rest } = topup
  return { ...rest, taxBehavior: rest.taxBehavior ?? null }
}

function sha256(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(stable(value))).digest('hex')
}

function stable(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stable)
  if (value && typeof value === 'object') {
    const sorted: Record<string, unknown> = {}
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      const item = (value as Record<string, unknown>)[key]
      if (item !== undefined) sorted[key] = stable(item)
    }
    return sorted
  }
  return value
}
