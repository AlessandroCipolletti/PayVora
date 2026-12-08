import { readFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { configFromEnv, redactConfig, resolveConfig } from '../config.js'
import { readManifest } from '../manifest/index.js'
import { Payvora, REQUIRED_SCHEMA_VERSION } from '../server/payvora.js'

export const PACKAGE_VERSION = '0.1.0'

const TOPICS: Record<string, string> = {
  configuration: 'Set PAYVORA_DATABASE_URL to sqlite:./payvora.sqlite, a postgres URL, or mysql:/mariadb: (optional mysql2). Set PAYVORA_STRIPE_SECRET_KEY and PAYVORA_STRIPE_WEBHOOK_SECRET. Fake mode: PAYVORA_STRIPE_MODE=fake. Run payvora migrate before serving traffic. Do not put secrets in client bundles.',
  checkout: 'Sync a plan, then call checkout.createSubscription or POST /v1/checkout/subscription. Treat the browser return URL as untrusted. Credits are granted from the signed webhook checkout.session.completed.',
  mpp: 'MPP is a Stripe charge challenge on POST /v1/orders/{id}/pay/mpp. A missing credential returns 402 and WWW-Authenticate. One open challenge is reused. An expired challenge is replaced on the next 402; a credential for it returns TOKEN_EXPIRED. Retry a pending confirm on the same challenge. Retry payment with Authorization: Payment. Live enablement requires a Stripe business profile and PAYVORA_LIVE_AUTHORIZED=true. Crypto modes are not supported. MCP does not accept the credential.',
  spt: 'POST /v1/orders/{id}/pay/spt with a merchant-scoped shared payment token. One PaymentIntent is confirmed under the order lock. A pending confirm is retried with the attempt idempotency key. Reconcile does not expire an attempt that already has a PaymentIntent. Payvora does not collect card numbers. The token is not accepted by MCP.',
  credits: 'Plans include creditsPerPeriod. tryDebit spends them. tryDebitWithAutoTopUp buys whole top-up packs when the plan has a synced top-up price and the subscription is renewing.',
  discounts: 'Admin upsert/sync/deactivate discount codes. Validate before Checkout. once_per_user requires userId. Subscription Checkout always collects a payment method. Redemptions are idempotent per Stripe checkout session.',
  orders: 'quotes.create freezes a guest price. orders.create returns an access token once. Checkout, SPT, and MPP share one open attempt. reconcile --apply expires attempting rows older than 15 minutes that have no PaymentIntent, and expires the Stripe Checkout Session. A processing attempt is reported and not expired. ORDER_PAID is published when the order is paid. Async hosts call fulfillment.runOnce. The result is readable only after fulfillment succeeds.',
  subscriptions: 'Owner portal creates a Stripe Customer Portal session. subscriptions.change upgrades immediately or schedules a downgrade with a Stripe subscription schedule. Without a subscription it returns Checkout. Reconcile --apply lands due downgrades.',
  admin: 'Admin HTTP under /v1/admin requires isAdmin. List accounts, payments, audit, and discount redemptions with q/cursor/limit. POST /v1/admin/credits/grant writes an audit row.',
  limitations: 'Payvora does not create Stripe accounts, hold funds, or issue payer wallets. Feature gates and paywall UI stay in the host app. Live MPP/SPT eligibility is a Stripe account property, not an SDK guarantee.',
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
    const version = await payvora.store.schemaVersion()
    return { version, migrated: version >= REQUIRED_SCHEMA_VERSION, requiredVersion: REQUIRED_SCHEMA_VERSION }
  } finally {
    await payvora.close()
  }
}

export async function inspectCommand(cwd = process.cwd()) {
  const packagePath = path.join(cwd, 'package.json')
  if (!existsSync(packagePath)) return { cwd, packageManager: null, framework: null, hasPayvora: false }
  const pkg = JSON.parse(readFileSync(packagePath, 'utf8'))
  const deps = { ...pkg.dependencies, ...pkg.devDependencies }
  const framework = deps.next ? 'next' : deps.express ? 'express' : deps.fastify ? 'fastify' : deps.hono ? 'hono' : 'node'
  return { cwd, packageManager: existsSync(path.join(cwd, 'pnpm-lock.yaml')) ? 'pnpm' : existsSync(path.join(cwd, 'yarn.lock')) ? 'yarn' : 'npm', framework, hasPayvora: Boolean(deps.payvora) }
}

export async function initCommand(options: { cwd?: string; dryRun?: boolean; apply?: boolean }) {
  const cwd = options.cwd ?? process.cwd()
  const inspection = await inspectCommand(cwd)
  const files = [
    { path: 'payvora.host.example.ts', contents: EXAMPLE_HOST },
    { path: '.env.payvora.example', contents: ENV_EXAMPLE },
  ]
  const plan = { dryRun: options.dryRun !== false && !options.apply, inspection, files: files.map((file) => file.path), manualSteps: ['Create a Stripe account', 'Set webhook endpoint to /internal/webhooks/stripe', 'Run payvora migrate', 'Do not set PAYVORA_LIVE_AUTHORIZED until a human approves live charges'] }
  if (!options.apply) return plan
  for (const file of files) {
    const target = path.join(cwd, file.path)
    if (existsSync(target)) continue
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, file.contents)
  }
  return { ...plan, dryRun: false, wrote: files.map((file) => file.path).filter((file) => existsSync(path.join(cwd, file))) }
}

export function docsCommand(topic: string) {
  const body = TOPICS[topic]
  if (!body) return { ok: false, topic, topics: Object.keys(TOPICS) }
  return { ok: true, topic, markdown: body }
}

export async function reconcileCommand(env: NodeJS.ProcessEnv = process.env, options: { apply?: boolean } = {}) {
  const config = resolveConfig(configFromEnv(env))
  const payvora = new Payvora({ storage: { databaseUrl: config.databaseUrl }, stripe: config.stripe, now: config.now })
  try {
    return { ...(await payvora.reconcile({ dryRun: !options.apply })), config: redactConfig(config) }
  } finally {
    await payvora.close()
  }
}

const ENV_EXAMPLE = `PAYVORA_DATABASE_URL=sqlite:./payvora.sqlite
PAYVORA_STRIPE_MODE=fake
PAYVORA_STRIPE_SECRET_KEY=sk_test_replace_me
PAYVORA_STRIPE_WEBHOOK_SECRET=whsec_replace_me
PAYVORA_STRIPE_BUSINESS_PROFILE_ID=
PAYVORA_CHANNELS=checkout
PAYVORA_CURRENCY=usd
PAYVORA_LIVE_AUTHORIZED=false
`

const EXAMPLE_HOST = `import { createPayvora } from 'payvora/server'
import { createPayvoraHandler } from 'payvora/http'

const payvora = createPayvora({
  storage: { databaseUrl: process.env.PAYVORA_DATABASE_URL! },
  stripe: {
    secretKey: process.env.PAYVORA_STRIPE_SECRET_KEY,
    webhookSecret: process.env.PAYVORA_STRIPE_WEBHOOK_SECRET,
    mode: process.env.PAYVORA_STRIPE_MODE === 'fake' ? 'fake' : 'test',
    channels: ['checkout'],
  },
})

await payvora.migrate()

export const handler = createPayvoraHandler({
  payvora,
  authenticate: async () => ({ accountId: 'acct_demo', isOwner: true }),
})
`
