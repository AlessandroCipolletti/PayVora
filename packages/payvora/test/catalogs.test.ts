// Feature coverage: versionedCatalogs
import assert from 'node:assert/strict'
import test from 'node:test'
import { PayvoraError } from '../dist/errors.js'
import { createPayvoraHandler } from '../dist/http/index.js'
import { createTestPayvora } from '../dist/testing/index.js'

const urls = { successUrl: 'https://app.test/success', cancelUrl: 'https://app.test/cancel' }

async function pricedPlan() {
  const clock = { now: new Date('2026-08-01T00:00:00.000Z') }
  const ctx = await createTestPayvora({ now: () => clock.now })
  const plan = await ctx.payvora.catalog.upsertPlan({
    slug: 'catalog-pro',
    name: 'Catalog Pro',
    creditsPerPeriod: 100,
    displayOrder: 1,
    fullMonthlyListAmountCents: 4000,
    discountedMonthlyAmountCents: 3000,
    annualDisplayMonthlyAmountCents: 2000,
  })
  return { ...ctx, clock, plan }
}

function entry(planId: string, credits: number, monthly: number) {
  return {
    planId,
    creditsPerPeriod: credits,
    prices: [
      { currency: 'usd', interval: 'year' as const, promotionalAmountCents: monthly * 10, listAmountCents: monthly * 12 },
      { currency: 'usd', interval: 'month' as const, promotionalAmountCents: monthly, listAmountCents: monthly + 1000 },
    ],
  }
}

test('drafts stay in the database, publish reuses a Stripe price, and the hash is stable', async () => {
  const ctx = await pricedPlan()
  const draft = await ctx.payvora.catalogs.createDraft({ name: 'August', metadata: { season: 'summer' } })
  assert.equal(draft.catalog?.status, 'draft')
  await ctx.payvora.catalogs.upsertEntry(draft.catalog!.id, entry(ctx.plan.id, 80, 3000))
  assert.equal((await ctx.payvora.catalog.getPlan(ctx.plan.id))?.stripeProductId, null)

  await ctx.payvora.catalog.syncPlan(ctx.plan.id)
  const synced = (await ctx.payvora.catalog.listPlanPrices(ctx.plan.id)).find((price) => price.interval === 'month')
  const published = await ctx.payvora.catalogs.publish(draft.catalog!.id)
  const entries = await ctx.payvora.catalogs.resolveForAccount({})
  const month = entries.entries[0]?.prices.find((price) => price.interval === 'month')
  assert.equal(published?.status, 'published')
  assert.equal(month?.stripePriceId, synced?.stripePriceId)
  assert.equal((await ctx.payvora.catalog.listPlanPrices(ctx.plan.id)).find((price) => price.interval === 'month')?.promotionalAmountCents, 3000)

  const clone = await ctx.payvora.catalogs.createDraft({ name: 'August copy', fromCatalogId: published!.id })
  assert.equal(clone.entries[0]?.creditsPerPeriod, 80)
  assert.equal(clone.entries[0]?.prices[0]?.stripePriceId, undefined)
  const again = await ctx.payvora.catalogs.publish(clone.catalog!.id)
  assert.equal(again?.configHash, published?.configHash)
  assert.equal((await ctx.payvora.catalogs.resolveForAccount({})).catalog?.id, again?.id)
  assert.equal((await ctx.payvora.catalogs.resolveForAccount({ cohortCatalogId: published!.id })).source, 'cohort')
  await ctx.payvora.catalogs.deleteDraft((await ctx.payvora.catalogs.createDraft({ name: 'throwaway', fromCatalogId: again!.id })).catalog!.id)
  await assert.rejects(() => ctx.payvora.catalogs.deleteDraft(again!.id), (error: PayvoraError) => error.code === 'INVALID_INPUT')
  await ctx.payvora.close()
})

test('a subscriber stays on the purchased entry when a new catalog is published', async () => {
  const ctx = await pricedPlan()
  await ctx.payvora.catalog.syncPlan(ctx.plan.id)
  const first = await ctx.payvora.catalogs.createDraft({ name: 'v1' })
  await ctx.payvora.catalogs.upsertEntry(first.catalog!.id, entry(ctx.plan.id, 80, 3000))
  const published = await ctx.payvora.catalogs.publish(first.catalog!.id)
  const session = await ctx.payvora.checkout.createSubscription({ accountId: 'ws_grandfather', planId: ctx.plan.id, billingInterval: 'month', ...urls })
  await ctx.payvora.webhooks.handleEvent(ctx.stripe.completeCheckout(session.id))
  const bound = await ctx.payvora.accounts.get('ws_grandfather')
  assert.equal(bound?.catalogId, published?.id)
  assert.equal(bound?.credits.available, 80)
  const subscription = await ctx.stripe.retrieveSubscription(bound!.stripeSubscriptionId!)
  assert.equal(subscription.metadata.configHash, published?.configHash)

  const next = await ctx.payvora.catalogs.createDraft({ name: 'v2' })
  await ctx.payvora.catalogs.upsertEntry(next.catalog!.id, entry(ctx.plan.id, 5, 5000))
  await ctx.payvora.catalogs.publish(next.catalog!.id)
  const still = await ctx.payvora.accounts.get('ws_grandfather')
  assert.equal(still?.catalogEntryId, bound?.catalogEntryId)
  await ctx.payvora.webhooks.handleEvent(ctx.stripe.emitRenewal(bound!.stripeSubscriptionId!))
  assert.equal((await ctx.payvora.accounts.get('ws_grandfather'))?.credits.available, 160)
  const resolved = await ctx.payvora.catalogs.resolveForAccount({ accountId: 'ws_grandfather' })
  assert.equal(resolved.source, 'bound')
  assert.equal(resolved.catalog?.id, published?.id)
  await ctx.payvora.close()
})

test('an active overlay beats a bound catalog, and a cohort beats the overlay', async () => {
  const ctx = await pricedPlan()
  await ctx.payvora.catalog.syncPlan(ctx.plan.id)
  const base = await ctx.payvora.catalogs.createDraft({ name: 'base' })
  await ctx.payvora.catalogs.upsertEntry(base.catalog!.id, entry(ctx.plan.id, 80, 3000))
  const published = await ctx.payvora.catalogs.publish(base.catalog!.id)
  const session = await ctx.payvora.checkout.createSubscription({ accountId: 'ws_overlay', planId: ctx.plan.id, billingInterval: 'month', ...urls })
  await ctx.payvora.webhooks.handleEvent(ctx.stripe.completeCheckout(session.id))

  const overlay = await ctx.payvora.catalogs.createDraft({ name: 'Black Friday', isOverlay: true, overlayStartsAt: '2026-08-01T00:00:00.000Z', overlayEndsAt: '2026-08-03T00:00:00.000Z' })
  await ctx.payvora.catalogs.upsertEntry(overlay.catalog!.id, entry(ctx.plan.id, 40, 1500))
  const live = await ctx.payvora.catalogs.publish(overlay.catalog!.id)
  assert.equal((await ctx.payvora.catalogs.resolveForAccount({ accountId: 'ws_overlay' })).source, 'overlay')
  ctx.clock.now = new Date('2026-08-04T00:00:00.000Z')
  assert.equal((await ctx.payvora.catalogs.resolveForAccount({ accountId: 'ws_overlay' })).source, 'bound')
  assert.equal((await ctx.payvora.catalogs.resolveForAccount({ accountId: 'ws_overlay', cohortCatalogId: live!.id })).source, 'cohort')
  assert.equal((await ctx.payvora.catalogs.resolveForAccount({ cohortCatalogId: published!.id })).catalog?.id, published?.id)
  await ctx.payvora.close()
})

test('flat catalog calls keep working and the HTTP routes publish a draft', async () => {
  const ctx = await pricedPlan()
  const listed = await ctx.payvora.catalog.listPublicPlans()
  assert.equal(listed.length, 0)
  await ctx.payvora.catalog.syncAll()
  assert.equal((await ctx.payvora.catalog.listPublicPlans())[0]?.slug, 'catalog-pro')
  await ctx.payvora.catalog.upsertPlan({ slug: 'catalog-pro', name: 'Catalog Pro Plus', creditsPerPeriod: 100, fullMonthlyListAmountCents: 4000, discountedMonthlyAmountCents: 3000, annualDisplayMonthlyAmountCents: 2000 })
  assert.equal((await ctx.payvora.catalog.getPlan(ctx.plan.id))?.name, 'Catalog Pro Plus')
  const flat = await ctx.payvora.catalogs.resolveForAccount({})
  assert.equal(flat.source, 'default')
  assert.equal(flat.catalog, null)
  assert.equal(flat.entries[0]?.creditsPerPeriod, 100)

  const handler = createPayvoraHandler({ payvora: ctx.payvora, authenticate: async () => ({ isAdmin: true }) })
  const opened = await handler(new Request('http://payvora.test/v1/admin/catalogs', { method: 'POST', body: JSON.stringify({ name: 'HTTP' }) }))
  assert.equal(opened.status, 201)
  const body = await opened.json()
  const saved = await handler(new Request(`http://payvora.test/v1/admin/catalogs/${body.catalog.id}/entries`, { method: 'POST', body: JSON.stringify(entry(ctx.plan.id, 70, 3000)) }))
  assert.equal(saved.status, 200)
  const published = await handler(new Request(`http://payvora.test/v1/admin/catalogs/${body.catalog.id}/publish`, { method: 'POST' }))
  assert.equal(published.status, 200)
  const resolved = await handler(new Request('http://payvora.test/v1/catalog/resolve'))
  assert.equal((await resolved.json()).source, 'default')
  await ctx.payvora.close()
})

test('empty drafts cannot be published and checkout accepts a cohort catalog override', async () => {
  const ctx = await pricedPlan()
  const empty = await ctx.payvora.catalogs.createDraft({ name: 'Empty' })
  await assert.rejects(() => ctx.payvora.catalogs.publish(empty.catalog!.id), (error: PayvoraError) => error.code === 'INVALID_INPUT')

  const defaultDraft = await ctx.payvora.catalogs.createDraft({ name: 'Default' })
  await ctx.payvora.catalogs.upsertEntry(defaultDraft.catalog!.id, entry(ctx.plan.id, 100, 3000))
  await ctx.payvora.catalogs.publish(defaultDraft.catalog!.id)

  const cohortDraft = await ctx.payvora.catalogs.createDraft({ name: 'Cohort B', isOverlay: true, overlayStartsAt: '2026-01-01T00:00:00.000Z', overlayEndsAt: '2026-01-02T00:00:00.000Z' })
  await ctx.payvora.catalogs.upsertEntry(cohortDraft.catalog!.id, entry(ctx.plan.id, 150, 2500))
  const cohort = await ctx.payvora.catalogs.publish(cohortDraft.catalog!.id)

  const session = await ctx.payvora.checkout.createSubscription({
    accountId: 'ws_cohort_buyer',
    planId: ctx.plan.id,
    billingInterval: 'month',
    cohortCatalogId: cohort!.id,
    ...urls,
  })
  await ctx.payvora.webhooks.handleEvent(ctx.stripe.completeCheckout(session.id))
  const buyer = await ctx.payvora.accounts.get('ws_cohort_buyer')
  assert.equal(buyer?.catalogId, cohort?.id)
  assert.equal(buyer?.credits.available, 150)
  await ctx.payvora.close()
})

test('a published catalog hash follows the snapshotted tax behavior', async () => {
  const ctx = await createTestPayvora({ tax: { mode: 'stripe_tax', defaultTaxBehavior: 'exclusive', defaultTaxCode: 'txcd_10000000' } })
  const plan = await ctx.payvora.catalog.upsertPlan({
    slug: 'catalog-tax',
    name: 'Catalog Tax',
    creditsPerPeriod: 100,
    displayOrder: 1,
    fullMonthlyListAmountCents: 4000,
    discountedMonthlyAmountCents: 3000,
    annualDisplayMonthlyAmountCents: 2000,
    taxCode: 'txcd_20000000',
  })
  const exclusive = await ctx.payvora.catalogs.createDraft({ name: 'exclusive' })
  await ctx.payvora.catalogs.upsertEntry(exclusive.catalog!.id, entry(plan.id, 80, 3000))
  const first = await ctx.payvora.catalogs.publish(exclusive.catalog!.id)
  const inclusive = await ctx.payvora.catalogs.createDraft({ name: 'inclusive' })
  const priced = entry(plan.id, 80, 3000)
  await ctx.payvora.catalogs.upsertEntry(inclusive.catalog!.id, { ...priced, prices: priced.prices.map((price) => ({ ...price, taxBehavior: 'inclusive' as const })) })
  const second = await ctx.payvora.catalogs.publish(inclusive.catalog!.id)
  assert.notEqual(second?.configHash, first?.configHash)
  const again = await ctx.payvora.catalogs.publish((await ctx.payvora.catalogs.createDraft({ name: 'inclusive copy', fromCatalogId: second!.id })).catalog!.id)
  assert.equal(again?.configHash, second?.configHash)
  await ctx.payvora.close()
})
