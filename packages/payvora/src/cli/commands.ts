import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createBuyer } from '../buyer/client.js'
import { configFromEnv, redactConfig, resolveConfig, validateConfigEnv } from '../config.js'
import { PayvoraError } from '../errors.js'
import { resolveInitSelection } from '../features/configured.js'
import { featureListReport, formatFeatureList } from '../features/list.js'
import { disableFeature, enableFeatures } from '../features/lifecycle.js'
import { hasFeature } from '../features/runtime.js'
import { FEATURE_PRESETS, resolveFeatureSelection, type FeatureId } from '../features/registry.js'
import { suggestPreset, type PresetSuggestion } from '../features/suggest.js'
import { readManifest } from '../manifest/index.js'
import { Payvora } from '../server/payvora.js'
import { seedStarterCatalog } from '../server/seed.js'
import { inputs } from '../validation/contracts.js'
import { checkInput } from '../validation/schema.js'
import { runScenario, SCENARIOS } from './scenarios.js'

export const PACKAGE_VERSION = '1.0.0-rc.9'

const TOPICS: Record<string, string> = {
  configuration: 'Set PAYVORA_DATABASE_URL to sqlite:./payvora.sqlite, a postgres URL, or mysql:/mariadb: (optional mysql2). Set PAYVORA_STRIPE_SECRET_KEY and PAYVORA_STRIPE_WEBHOOK_SECRET. Fake mode: PAYVORA_STRIPE_MODE=fake. Run payvora migrate before serving traffic. Do not put secrets in client bundles.',
  checkout: 'Sync a plan, then call checkout.createSubscription or POST /v1/checkout/subscription. Treat the browser return URL as untrusted. Credits are granted from the signed webhook checkout.session.completed.',
  mpp: 'MPP is a Stripe charge challenge on POST /v1/orders/{id}/pay/mpp. A missing credential returns 402 and WWW-Authenticate. One open challenge is reused. An expired challenge is replaced on the next 402; a credential for it returns TOKEN_EXPIRED. Retry a pending confirm on the same challenge. Retry payment with Authorization: Payment. Live enablement requires a Stripe business profile and PAYVORA_LIVE_AUTHORIZED=true. Crypto modes are not supported. MCP does not accept the credential.',
  spt: 'POST /v1/orders/{id}/pay/spt with a merchant-scoped shared payment token. One PaymentIntent is confirmed under the order lock. A pending confirm is retried with the attempt idempotency key. Reconcile does not expire an attempt that already has a PaymentIntent. Payvora does not collect card numbers. The token is not accepted by MCP.',
  credits: 'Plans include creditsPerPeriod. Credits live in rollover, plan, promo, trial, and top-up lots. tryDebit spends the soonest rollover, then plan, then promo and trial, then top-ups. tryDebitWithAutoTopUp buys whole packs in the subscription currency. Paid top-ups stay frozen after cancel and return when the account subscribes again. getBalance and listLedger read the breakdown. A spending limit rejects a debit that would pass the day, week, or month cap.',
  discounts: 'Admin upsert/sync/deactivate discount codes. Validate before Checkout. once_per_user requires userId. Subscription Checkout always collects a payment method. Redemptions are idempotent per Stripe checkout session.',
  orders: 'quotes.create freezes a guest price. orders.create returns an access token once. Checkout, SPT, and MPP share one open attempt. reconcile --apply expires attempting rows older than 15 minutes that have no PaymentIntent, and expires the Stripe Checkout Session. A processing attempt with a PaymentIntent is retrieved from Stripe: succeeded settles the order, a terminal failure releases the channel, and a still-processing intent is reported. order.paid is written when the order is paid. Async hosts call fulfillment.runOnce. The result is readable only after fulfillment succeeds.',
  subscriptions: 'Owner portal creates a Stripe Customer Portal session. Pass configurationId or features to limit cancel, plan changes, payment methods, invoices, and customer edits. subscriptions.change upgrades immediately or schedules a downgrade. previewChange quotes the invoice. cancel, reactivate, pause, resume, and renewEarly cover the lifecycle. grantSaveOffer grants retention credits with a cooldown. Reconcile --apply lands due downgrades.',
  admin: 'Admin HTTP under /v1/admin requires isAdmin. List accounts, payments, audit, and discount redemptions with q/cursor/limit. POST /v1/admin/credits/grant writes an audit row.',
  limitations: 'Payvora does not create Stripe accounts, hold funds, or issue payer wallets. Feature gates and paywall UI stay in the host app. Live MPP/SPT eligibility is a Stripe account property, not an SDK guarantee.',
  buyer: 'payvora buy talks to a merchant HTTP API. Use services, plans, quote, order, status, checkout, spt, mpp, result, refund, cancel, and receipt with --base-url. Pack and plan purchases send the host account bearer with --account-token. The host authenticate callback maps that bearer to accountId. Owner portal and admin routes stay on the host session.',
  catalog: 'payvora catalog upsert-plan, upsert-pack, upsert-one-time, and set-price take --input JSON. payvora catalog sync --all syncs every currency. payvora catalog seed --starter writes a placeholder plan, pack, one-time price, euro amounts, and an example service. Replace those amounts before live charges. The host stores the returned ids on its own products.',
  mcp: 'payvora mcp serves Checkout-only tools over stdio. pay_order returns a Checkout URL. Do not put shared payment tokens or Payment credentials in tool arguments.',
  install: 'Choose a preset before the first migrate. payvora init with no --preset or --features throws FEATURES_NOT_CONFIGURED. Run payvora features list --json, then payvora init --preset <name> --recipe nest|next|node, payvora migrate, and payvora doctor. Do not enable all unless the user asks. payvora worker run --register loads handlers before it claims async jobs. Configure PAYVORA_* only. Payvora does not depend on Filevora. A host may install both.',
  trials: 'Read the open card-required trial with accounts.get(accountId).activeTrial, trials.getForAccount(accountId), or GET /v1/trials/current. Each is null when no trial is pending_card, active, or converting. trials.listForAccount(accountId) returns every trial, newest first, including converted, canceled, and failed rows. During an active SetupIntent trial the account status is trialing and stripeSubscriptionId is null until conversion. The reads omit payment method ids, card fingerprints, and Stripe secrets. hasPaymentMethod is true when a card is saved.',
}

export async function infoCommand() {
  const manifest = readManifest()
  return { name: 'payvora', version: PACKAGE_VERSION, manifestVersion: manifest.version, needsAccount: false, hostedControlPlane: false }
}

export async function doctorCommand(env: NodeJS.ProcessEnv = process.env) {
  const payvora = new Payvora(configFromEnv(env))
  try {
    return await payvora.doctor()
  } finally {
    await payvora.close()
  }
}

export async function migrateCommand(env: NodeJS.ProcessEnv = process.env) {
  const payvora = new Payvora(configFromEnv(env))
  try {
    return await payvora.migrate()
  } finally {
    await payvora.close()
  }
}

export async function migrateStatusCommand(env: NodeJS.ProcessEnv = process.env) {
  const payvora = new Payvora(configFromEnv(env))
  try {
    await payvora.readyPromise()
    return await payvora.store.migrationReport(payvora.config.features)
  } finally {
    await payvora.close()
  }
}

export async function migratePlanCommand(env: NodeJS.ProcessEnv = process.env) {
  const status = await migrateStatusCommand(env)
  return {
    ...status,
    applyNeeded: !status.migrated,
    plan: status.migrated ? 'Every feature baseline is applied.' : `Run payvora migrate to apply ${status.pending.join(', ')}.`,
  }
}

export function configValidateCommand(env: NodeJS.ProcessEnv = process.env) {
  return validateConfigEnv(env)
}

export async function discoveryExportCommand(env: NodeJS.ProcessEnv = process.env) {
  const config = resolveConfig(configFromEnv(env))
  const payvora = new Payvora({ storage: { databaseUrl: config.databaseUrl }, stripe: config.stripe, currency: config.currency, liveAuthorized: config.liveAuthorized, verifiedChannels: config.verifiedChannels, now: config.now, features: config.features, featureEnv: null })
  try {
    await payvora.readyPromise()
    const services = await payvora.services.list()
    return {
      services: services.map((service) => ({ id: service.id, version: service.version, description: service.description })),
      paymentCapabilities: payvora.discovery.paymentCapabilities(),
      config: redactConfig(config),
    }
  } finally {
    await payvora.close()
  }
}

export async function scenarioCommand(name: string) {
  return runScenario(name)
}

export function scenarioNames() {
  return [...SCENARIOS]
}

export async function catalogCommand(action: string, env: NodeJS.ProcessEnv = process.env, input?: Record<string, unknown>, flags: { all?: boolean; starter?: boolean; planId?: string; packageId?: string; offerId?: string } = {}) {
  if (action === 'upsert-plan') checkInput(inputs.planUpsert, input ?? {})
  if (action === 'upsert-pack') checkInput(inputs.packUpsert, input ?? {})
  if (action === 'upsert-one-time') checkInput(inputs.oneTimeUpsert, input ?? {})
  if (action === 'set-price') checkCatalogPrice(input ?? {})
  const payvora = new Payvora(configFromEnv(env))
  try {
    await payvora.migrate()
    if (action === 'seed' && flags.starter) return await seedStarterCatalog(payvora)
    if (action === 'sync' && flags.all) return await payvora.catalog.syncAll()
    if (action === 'sync' && flags.planId) return await payvora.catalog.syncPlan(flags.planId)
    if (action === 'sync' && flags.packageId) return await payvora.catalog.syncCreditPackage(flags.packageId)
    if (action === 'sync' && flags.offerId) return await payvora.catalog.syncOneTimePrice(flags.offerId)
    if (action === 'upsert-plan') return await payvora.catalog.upsertPlan(input as never)
    if (action === 'upsert-pack') return await payvora.catalog.upsertCreditPackage(input as never)
    if (action === 'upsert-one-time') return await payvora.catalog.upsertOneTimePrice(input as never)
    if (action === 'set-price') return await setCatalogPrice(payvora, input ?? {})
    return { ok: false, code: 'INVALID_INPUT', message: `Unknown catalog action ${action}` }
  } finally {
    await payvora.close()
  }
}

function priceBody(input: Record<string, unknown>): Record<string, unknown> {
  const { kind: ignored, ...rest } = input
  void ignored
  return rest
}

function oneTimeBody(input: Record<string, unknown>): Record<string, unknown> {
  const body = priceBody(input)
  if (body.offerId === undefined && typeof body.packageId === 'string') {
    body.offerId = body.packageId
  }
  delete body.packageId
  return body
}

function checkCatalogPrice(input: Record<string, unknown>): void {
  const kind = input.kind
  if (kind === 'plan') {
    checkInput(inputs.planPrice, priceBody(input))
    return
  }
  if (kind === 'pack') {
    checkInput(inputs.packPrice, priceBody(input))
    return
  }
  if (kind === 'one-time') {
    checkInput(inputs.oneTimePrice, oneTimeBody(input))
    return
  }
  if (kind === 'top-up') {
    checkInput(inputs.topUpPrice, priceBody(input))
    return
  }
  checkInput({ kind: 'enum', values: ['plan', 'pack', 'one-time', 'top-up'] }, kind, 'kind')
}

async function setCatalogPrice(payvora: Payvora, input: Record<string, unknown>) {
  const kind = input.kind
  if (kind === 'plan') return payvora.catalog.upsertPlanPrice(priceBody(input) as never)
  if (kind === 'pack') return payvora.catalog.upsertCreditPackagePrice(priceBody(input) as never)
  if (kind === 'one-time') return payvora.catalog.upsertOneTimeCurrency(oneTimeBody(input) as never)
  if (kind === 'top-up') return payvora.catalog.upsertPlanTopUp(priceBody(input) as never)
  return { ok: false, code: 'INVALID_INPUT', message: 'set-price needs kind plan, pack, one-time, or top-up' }
}

export async function buyCommand(input: {
  action: string
  baseUrl?: string
  fetchImpl?: typeof fetch
  accessToken?: string
  token?: string
  credential?: string
  serviceId?: string
  quoteId?: string
  orderId?: string
  idempotencyKey?: string
  input?: Record<string, unknown>
  successUrl?: string
  cancelUrl?: string
  challengeId?: string
  reason?: string
  oneTimePriceId?: string
  currency?: string
  accountId?: string
  accountToken?: string
  packageId?: string
  planId?: string
  channel?: string
  billingInterval?: string
  amountMinor?: number
}) {
  if (!input.baseUrl) return { ok: false, code: 'INVALID_INPUT', message: 'Missing --base-url' }
  const buyer = createBuyer({ baseUrl: input.baseUrl, fetchImpl: input.fetchImpl })
  const key = input.idempotencyKey ?? `buy-${input.action}`
  switch (input.action) {
    case 'services':
      return buyer.listServices()
    case 'plans':
      return buyer.listPlans()
    case 'capabilities':
      return buyer.paymentCapabilities()
    case 'quote':
      return buyer.quote({ serviceId: input.serviceId || undefined, oneTimePriceId: input.oneTimePriceId, currency: input.currency, input: input.input ?? {} })
    case 'order':
      return buyer.createOrder(input.quoteId ?? '', key)
    case 'status':
      return buyer.getOrder(input.orderId ?? '', input.accessToken ?? '')
    case 'checkout':
      return buyer.payCheckout(input.orderId ?? '', input.accessToken ?? '', { successUrl: input.successUrl ?? 'https://app.test/success', cancelUrl: input.cancelUrl ?? 'https://app.test/cancel' }, key)
    case 'spt':
      return buyer.paySpt(input.orderId ?? '', input.accessToken ?? '', input.token ?? '', key)
    case 'mpp':
      return buyer.payMpp(input.orderId ?? '', input.accessToken ?? '', { credential: input.credential, challengeId: input.challengeId })
    case 'result':
      return buyer.getResult(input.orderId ?? '', input.accessToken ?? '')
    case 'refund':
      return buyer.requestRefund(input.orderId ?? '', input.accessToken ?? '', input.reason, input.amountMinor)
    case 'cancel':
      return buyer.cancel(input.orderId ?? '', input.accessToken ?? '')
    case 'receipt':
      return buyer.receipt(input.orderId ?? '', input.accessToken ?? '')
    case 'pack':
      return buyer.payCreditPackage(input.accountId ?? '', input.accountToken ?? '', { packageId: input.packageId, channel: input.channel ?? 'checkout', currency: input.currency, successUrl: input.successUrl ?? 'https://app.test/success', cancelUrl: input.cancelUrl ?? 'https://app.test/cancel', sharedPaymentToken: input.token } as { packageId: string; channel: 'checkout' | 'spt' | 'mpp'; currency?: string; successUrl?: string; cancelUrl?: string; sharedPaymentToken?: string }, key)
    case 'plan':
      return buyer.paySubscription(input.accountId ?? '', input.accountToken ?? '', { planId: input.planId, billingInterval: input.billingInterval ?? 'month', channel: input.channel ?? 'checkout', currency: input.currency, successUrl: input.successUrl ?? 'https://app.test/success', cancelUrl: input.cancelUrl ?? 'https://app.test/cancel', sharedPaymentToken: input.token } as { planId: string; billingInterval: 'month' | 'year'; channel: 'checkout' | 'spt' | 'mpp'; currency?: string; successUrl?: string; cancelUrl?: string; sharedPaymentToken?: string }, key)
    default:
      return { ok: false, code: 'INVALID_INPUT', message: `Unknown buy action ${input.action}` }
  }
}

function suggestedNext(installPayvora: boolean, suggestion: PresetSuggestion): { warning: string | null; next: string[] } {
  const prefix = installPayvora ? ['pnpm add payvora'] : []
  if (suggestion.preset === 'all' && suggestion.signal === 'no feature-specific host files') {
    return {
      warning: 'Suggested preset all because host files do not name a product. Pass --preset or --features to payvora init. This suggestion is not a set to install.',
      next: [...prefix, 'payvora features list --json', 'payvora init --preset <name>'],
    }
  }
  return {
    warning: null,
    next: [...prefix, `payvora init --preset ${suggestion.preset}`, 'payvora migrate', 'payvora doctor'],
  }
}

export async function inspectCommand(cwd = process.cwd()) {
  const packagePath = path.join(cwd, 'package.json')
  const envFile = existsSync(path.join(cwd, '.env'))
  const envExample = existsSync(path.join(cwd, '.env.payvora.example'))
  const databaseUrlSet = Boolean(process.env.PAYVORA_DATABASE_URL) || envFileContains(path.join(cwd, '.env'), 'PAYVORA_DATABASE_URL')
  const suggestion = suggestPreset(cwd)
  if (!existsSync(packagePath)) {
    return { cwd, packageManager: null, framework: null, hasPayvora: false, hasFilevora: false, envFile, envExample, databaseUrlSet, preset: suggestion.preset, signal: suggestion.signal, ...suggestedNext(false, suggestion) }
  }
  const pkg = JSON.parse(readFileSync(packagePath, 'utf8'))
  const deps = { ...pkg.dependencies, ...pkg.devDependencies }
  const framework = deps['@nestjs/common'] || deps['@nestjs/core'] ? 'nest' : deps.next ? 'next' : deps.express ? 'express' : deps.fastify ? 'fastify' : deps.hono ? 'hono' : 'node'
  const hasPayvora = Boolean(deps.payvora)
  return {
    cwd,
    packageManager: existsSync(path.join(cwd, 'pnpm-lock.yaml')) ? 'pnpm' : existsSync(path.join(cwd, 'yarn.lock')) ? 'yarn' : 'npm',
    framework,
    hasPayvora,
    hasFilevora: Boolean(deps.filevora),
    envFile,
    envExample,
    databaseUrlSet,
    preset: suggestion.preset,
    signal: suggestion.signal,
    ...suggestedNext(!hasPayvora, suggestion),
  }
}

function envFileContains(file: string, key: string): boolean {
  if (!existsSync(file)) return false
  return readFileSync(file, 'utf8').split('\n').some((line) => line.trim().startsWith(`${key}=`))
}

export async function initCommand(options: { cwd?: string; dryRun?: boolean; apply?: boolean; force?: boolean; seed?: boolean; env?: NodeJS.ProcessEnv; recipe?: 'nest' | 'next' | 'node'; features?: string; preset?: string }) {
  const selected = resolveInitSelection({ features: options.features, preset: options.preset })
  if (!selected) {
    throw new PayvoraError(
      'FEATURES_NOT_CONFIGURED',
      {},
      `Pass --preset <name> or --features <ids> to payvora init. Presets: ${Object.keys(FEATURE_PRESETS).join(', ')}.`,
    )
  }
  const cwd = options.cwd ?? process.cwd()
  const inspection = await inspectCommand(cwd)
  const framework = options.recipe ?? inspection.framework
  const files = [
    { path: 'payvora.host.example.ts', contents: hostExample(framework, selected) },
    { path: '.env.payvora.example', contents: envExample(selected) },
    { path: 'README.payvora.md', contents: README_POINTER },
  ]
  const plan = { dryRun: options.dryRun !== false && !options.apply, recipe: options.recipe ?? null, features: selected, inspection, files: files.map((file) => file.path), manualSteps: ['Create a Stripe account', 'Set webhook endpoint to /internal/webhooks/stripe', 'Run payvora migrate', 'Run payvora catalog seed --starter or payvora init --apply', 'Do not set PAYVORA_LIVE_AUTHORIZED until a human approves live charges'] }
  if (!options.apply) return plan
  const wrote: string[] = []
  for (const file of files) {
    const target = path.join(cwd, file.path)
    if (existsSync(target) && !options.force) continue
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, file.contents)
    wrote.push(file.path)
  }
  let seed: unknown
  if (options.seed) {
    try {
      seed = await catalogCommand('seed', options.env, undefined, { starter: true })
    } catch (error) {
      seed = { ok: false, message: error instanceof Error ? error.message : 'Seed skipped' }
    }
  }
  return { ...plan, dryRun: false, wrote, seed }
}

const DOC_FILES: Record<string, string> = {
  configuration: 'docs/configuration.md',
  checkout: 'docs/guides/checkout.md',
  mpp: 'docs/guides/mpp.md',
  spt: 'docs/guides/direct-spt.md',
  credits: 'docs/guides/credits.md',
  discounts: 'docs/guides/discounts-portal.md',
  orders: 'docs/guides/guest-orders.md',
  subscriptions: 'docs/guides/discounts-portal.md',
  admin: 'docs/agents/host-integration.md',
  limitations: 'docs/limitations.md',
  buyer: 'docs/agents/buyer.md',
  mcp: 'docs/agents/mcp.md',
  install: 'docs/agents/install.md',
  trials: 'docs/guides/trials.md',
}

export function docsCommand(topic: string) {
  const relative = DOC_FILES[topic]
  const loaded = relative ? readDoc(relative) : null
  const body = loaded ?? TOPICS[topic]
  if (!body) return { ok: false, topic, topics: Object.keys(TOPICS) }
  return { ok: true, topic, markdown: body, source: loaded ? relative : 'builtin' }
}

function readDoc(relative: string): string | null {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const candidates = [path.resolve(process.cwd(), relative), path.resolve(here, '../../../../', relative), path.resolve(here, '../../../', relative)]
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue
    const text = readFileSync(candidate, 'utf8').trim()
    return text.length > 2500 ? `${text.slice(0, 2500)}\n\n…` : text
  }
  return null
}

export async function reconcileCommand(env: NodeJS.ProcessEnv = process.env, options: { apply?: boolean; enableTaxOnExistingSubscriptions?: boolean } = {}) {
  const config = resolveConfig(configFromEnv(env))
  const payvora = new Payvora({ storage: { databaseUrl: config.databaseUrl }, stripe: config.stripe, now: config.now, features: config.features, featureEnv: null })
  try {
    return { ...(await payvora.reconcile({ dryRun: !options.apply, enableTaxOnExistingSubscriptions: Boolean(options.enableTaxOnExistingSubscriptions) })), config: redactConfig(config) }
  } finally {
    await payvora.close()
  }
}

const ENV_EXAMPLE = `PAYVORA_DATABASE_URL=postgres://payvora:payvora@127.0.0.1:5432/payvora
PAYVORA_FEATURES=all
PAYVORA_STRIPE_MODE=fake
PAYVORA_STRIPE_API_VERSION=2026-11-18.endive
PAYVORA_STRIPE_SECRET_KEY=sk_test_replace_me
PAYVORA_STRIPE_WEBHOOK_SECRET=whsec_replace_me
PAYVORA_STRIPE_BUSINESS_PROFILE_ID=
PAYVORA_CHANNELS=checkout
PAYVORA_VERIFIED_CHANNELS=
PAYVORA_CURRENCY=usd
PAYVORA_LIVE_AUTHORIZED=false
PAYVORA_PUBLIC_USAGE_ENDPOINT=false
PAYVORA_PUBLIC_USAGE_VERSION=major
PAYVORA_TAX_MODE=off
# PAYVORA_TAX_BEHAVIOR=exclusive
# PAYVORA_TAX_CODE=
PAYVORA_TAX_ON_ERROR=fail
PAYVORA_RETENTION_WEBHOOK_INBOX_DAYS=30
PAYVORA_RETENTION_PUBLISHED_OUTBOX_DAYS=30
PAYVORA_RETENTION_EXPIRED_CHALLENGES_DAYS=7
PAYVORA_RETENTION_SETTLED_RESERVATIONS_DAYS=90
PAYVORA_RETENTION_BATCH_SIZE=1000
PAYVORA_RETENTION_AUTO_PRUNE=false
# PAYVORA_BUYER_BASE_URL=https://app.example/payvora
# PAYVORA_ORDER_ACCESS_TOKEN=
# PAYVORA_SPT_TOKEN=
# PAYVORA_PAYMENT_CREDENTIAL=
# PAYVORA_POSTGRES_URL=
# PAYVORA_MYSQL_URL=
# PAYVORA_STRIPE_TEST_KEY=
`

const README_POINTER = `# Payvora in this app

Start at docs/agents/host-integration.md in the Payvora repository, then llms.txt.
Run \`payvora migrate\` and \`payvora doctor --json\` before serving traffic.
Payvora and Filevora are separate packages. They can share a database URL because their tables use different prefixes.
`

function envExample(features: string): string {
  return ENV_EXAMPLE.replace('PAYVORA_FEATURES=all', `PAYVORA_FEATURES=${features}`)
}

function selectionHas(features: string | null, id: FeatureId): boolean {
  if (!features) return true
  return resolveFeatureSelection(features).includes(id)
}

function hostExample(framework: string | null, features: string | null): string {
  const mount = framework === 'next'
    ? 'Next.js App Router: export GET, POST, and PATCH from app/payvora/[[...path]]/route.ts and return handler(request). Do not parse the webhook body before the handler.'
    : framework === 'nest'
      ? 'Nest controller: copy the raw request bytes into a Web Request, then return handler(request). Read POST /internal/webhooks/stripe before the JSON body parser.'
      : framework === 'express'
        ? 'Express: app.use(middleware) before express.json(). middleware reads the raw body, including POST /internal/webhooks/stripe.'
        : framework === 'fastify'
          ? 'Register a Fastify route that calls `handler` with a Web Request. Keep the webhook body raw.'
          : framework === 'hono'
            ? 'Return `handler(c.req.raw)` from a Hono route. Keep the webhook body raw.'
            : 'node:http: createServer(middleware). Express: app.use(middleware) before express.json(). middleware reads the raw body, including POST /internal/webhooks/stripe.'
  const usesMiddleware = framework !== 'next' && framework !== 'nest' && framework !== 'fastify' && framework !== 'hono'
  const httpImport = usesMiddleware
    ? "import { createPayvoraHandler, expressMiddleware } from 'payvora/http'"
    : "import { createPayvoraHandler } from 'payvora/http'"
  const expressExport = usesMiddleware ? '\nexport const middleware = expressMiddleware(handler)\n' : '\n'
  const seed = selectionHas(features, 'catalog')
  const serverImport = seed
    ? "import { createPayvora, seedStarterCatalog } from 'payvora/server'"
    : "import { createPayvora } from 'payvora/server'"
  const seedCall = seed ? 'await seedStarterCatalog(payvora)\n' : ''
  return `${serverImport}
${httpImport}

// ${mount}
// The handler serves plans, credit packages, and one-time prices.
// authenticate returns { accountId, isOwner, isAdmin } from the host session.
// Do not import Filevora here. Mount Filevora on its own routes if the host uses both.
// Replace starter amounts before live charges.
// Async fulfillment: payvora worker run --register ./payvora.services.js

const payvora = createPayvora({
  storage: { databaseUrl: process.env.PAYVORA_DATABASE_URL! },
  features: ${features ? `'${features}'` : 'process.env.PAYVORA_FEATURES'},
  stripe: {
    secretKey: process.env.PAYVORA_STRIPE_SECRET_KEY,
    webhookSecret: process.env.PAYVORA_STRIPE_WEBHOOK_SECRET,
    mode: process.env.PAYVORA_STRIPE_MODE === 'fake' ? 'fake' : 'test',
    channels: ['checkout'],
  },
})

await payvora.migrate()
${seedCall}

export const handler = createPayvoraHandler({
  payvora,
  authenticate: async (request) => ({
    accountId: request.headers.get('x-account-id') ?? 'acct_demo',
    isOwner: true,
    isAdmin: request.headers.get('x-admin') === '1',
  }),
})${expressExport}`
}

async function loadWorkerHandlers(payvora: Payvora, register: string): Promise<{ ok: false; code: string; message: string } | null> {
  const loaded = await import(pathToFileURL(path.resolve(register)).href) as { default?: unknown; registerServices?: unknown }
  const registerFn = typeof loaded.registerServices === 'function' ? loaded.registerServices : loaded.default
  if (typeof registerFn !== 'function') {
    return { ok: false, code: 'INVALID_INPUT', message: 'The register module must export a function that receives the Payvora instance.' }
  }
  await registerFn(payvora)
  return null
}

export async function pruneCommand(env: NodeJS.ProcessEnv = process.env, options: { dryRun?: boolean } = {}) {
  const payvora = new Payvora(configFromEnv(env))
  try {
    return await payvora.maintenance.prune({ dryRun: options.dryRun === true })
  } finally {
    await payvora.close()
  }
}

export async function workerCommand(env: NodeJS.ProcessEnv = process.env, options: { once?: boolean; intervalMs?: number; register?: string } = {}) {
  if (!options.register) {
    return { ok: false, code: 'INVALID_INPUT', message: 'Pass --register <module> so the worker loads service handlers before it claims jobs.' }
  }
  const payvora = new Payvora(configFromEnv(env))
  try {
    const loaded = await loadWorkerHandlers(payvora, options.register)
    if (loaded) return loaded
    if (options.once) {
      const swept = await runWorkerSweep(payvora)
      return swept.fulfillment
    }
    let running = true
    process.once('SIGINT', () => {
      running = false
    })
    while (running) {
      const swept = await runWorkerSweep(payvora)
      if (!running) return { ok: true, stopped: true, last: swept.fulfillment }
      if (!swept.fulfillment.processed && swept.outbox.claimed === 0) await new Promise((resolve) => setTimeout(resolve, options.intervalMs ?? 1000))
    }
    return { ok: true, stopped: true }
  } finally {
    await payvora.close()
  }
}

export function featuresListCommand() {
  return featureListReport()
}

export function featuresListText(): string {
  return formatFeatureList(featureListReport())
}

export async function featuresEnableCommand(env: NodeJS.ProcessEnv, ids: readonly string[], options: { apply?: boolean; grantNow?: boolean; failAfter?: number } = {}) {
  return enableFeatures(env, ids, options)
}

export async function featuresDisableCommand(env: NodeJS.ProcessEnv, id: string, options: { apply?: boolean } = {}) {
  return disableFeature(env, id, options)
}

async function runWorkerSweep(payvora: Payvora) {
  const fulfillment = hasFeature(payvora, 'guest-orders') ? await payvora.fulfillment.runOnce() : { processed: false }
  const outbox = await payvora.outbox.processBatch()
  if (hasFeature(payvora, 'vouchers')) await payvora.vouchers.expireDue()
  if (hasFeature(payvora, 'credit-reservations')) await payvora.credits.expireDueReservations()
  if (hasFeature(payvora, 'credit-drips')) await payvora.credits.processDueDrips()
  if (hasFeature(payvora, 'credits')) await payvora.credits.expireDueLots()
  if (hasFeature(payvora, 'custom-contracts')) await payvora.accounts.expireDueManualPlans()
  if (hasFeature(payvora, 'trials')) await payvora.trials.processDue()
  if (payvora.config.retention.autoPruneInWorker) await payvora.maintenance.prune()
  return { fulfillment, outbox }
}
