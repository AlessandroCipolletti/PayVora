import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  CORE_FEATURE,
  FEATURE_IDS,
  FEATURE_PRESETS,
  FEATURES,
  type FeatureId,
  type FeaturePresetName,
} from './registry.js'

const SKIP: Record<FeatureId, string> = {
  catalog: 'the host does not sell plans, credit packages, or one-time prices.',
  credits: 'balances are not prepaid credits. A subscription can exist without this feature.',
  'credit-reservations': 'a debit should settle immediately. This feature requires credits.',
  'credit-debt': 'a clawback must not leave the account negative. This feature requires credits.',
  subscriptions: 'there is no recurring plan. This feature does not require credits.',
  'auto-top-up': 'the host does not sell an automatic pack at a low balance. This feature requires subscriptions and credits.',
  'metered-overage': 'usage above the included credits is not billed. This feature requires subscriptions and credits.',
  'account-purchases': 'signed-in users do not buy packs, one-time prices, or subscriptions. This feature does not require subscriptions or credits.',
  discounts: 'prices are never reduced by a code. This feature requires catalog.',
  'guest-orders': 'every buyer is a signed-in account. This feature requires catalog.',
  'agent-payments': 'Checkout is the only channel. This feature requires catalog and at least one of guest-orders or account-purchases.',
  'custom-contracts': 'every subscriber uses a public plan. This feature requires subscriptions.',
  trials: 'the first charge is immediate. This feature does not require credits. It requires subscriptions.',
  'catalog-versions': 'every subscriber should see the current price. This feature requires catalog and subscriptions.',
  vouchers: 'credits are not granted by a code. This feature requires credits.',
  'credit-drips': 'an annual grant is paid upfront. This feature requires credits and subscriptions. It is not part of credits-only.',
  addons: 'the subscription has no extra recurring items. This feature requires subscriptions. A positive creditsPerPeriod also requires credits.',
  seats: 'the quantity stays 1. This feature requires subscriptions. Scaling a credit grant by seats also requires credits.',
}

const NEEDS: Array<{ need: string; preset: string }> = [
  { need: 'Monthly plans', preset: '`saas`' },
  { need: 'Prepaid credits', preset: '`credits-only` or `saas-credits`' },
  { need: 'Agent-paid APIs', preset: '`paid-api`' },
  { need: 'Every selectable feature', preset: '`all`' },
]

export interface InstallCounts {
  features: number
  tables: number
  routes: number
}

export function presetInstall(name: FeaturePresetName): InstallCounts {
  const ids = FEATURE_PRESETS[name]
  const tables = new Set<string>(CORE_FEATURE.tables)
  const routes = new Set<string>(CORE_FEATURE.routes)
  for (const id of ids) {
    for (const table of FEATURES[id].tables) {
      tables.add(table)
    }
    for (const route of FEATURES[id].routes) {
      routes.add(route)
    }
  }
  return { features: ids.length, tables: tables.size, routes: routes.size }
}

export function presetWebhookEvents(name: FeaturePresetName): string[] {
  const events = [...CORE_FEATURE.webhookEvents]
  const seen = new Set(events)
  for (const id of FEATURE_PRESETS[name]) {
    for (const event of FEATURES[id].webhookEvents) {
      if (seen.has(event)) continue
      seen.add(event)
      events.push(event)
    }
  }
  return events
}

function listed(values: readonly string[]): string {
  if (values.length === 0) {
    return 'none'
  }
  return values.join(', ')
}

function requires(values: readonly string[]): string {
  if (values.length === 0) {
    return 'none'
  }
  return values.join(', ')
}

export function renderFeatureGuide(): string {
  const all = presetInstall('all')
  const presetRows = (Object.keys(FEATURE_PRESETS) as FeaturePresetName[]).map((name) => {
    const counts = presetInstall(name)
    return `| \`${name}\` | ${counts.features} | ${counts.tables} | ${counts.routes} |`
  })
  const needRows = NEEDS.map((row) => `| ${row.need} | ${row.preset} |`)
  const sections = FEATURE_IDS.map((id) => {
    const feature = FEATURES[id]
    return [
      `## ${id}`,
      '',
      feature.summary,
      '',
      `Skip it when ${SKIP[id]}`,
      '',
      `Requires all: ${requires(feature.requires.all)}`,
      `Requires any: ${requires(feature.requires.any)}`,
      '',
      `Tables (${feature.tables.length}): ${listed(feature.tables)}`,
      '',
      `Routes (${feature.routes.length}): ${listed(feature.routes)}`,
      '',
      `Stripe events: ${listed(feature.webhookEvents)}`,
      '',
      `Config: ${listed(feature.config)}`,
      '',
      `Env: ${listed(feature.env)}`,
      '',
      `Activation: ${feature.activation.policy}. ${feature.activation.summary}`,
      '',
      `Disable: ${feature.liveState}`,
      '',
    ].join('\n')
  })
  return [
    '# Features',
    '',
    'Choose one preset before the first `payvora migrate` and before `payvora init`. `payvora init` with no `--preset` or `--features` throws `FEATURES_NOT_CONFIGURED`. The first migrate creates the tables for core and that preset. Disabling a feature later never drops a table or deletes rows. A later feature is `payvora features enable <id> --plan`, then `--apply`. There is no command that removes tables.',
    '',
    `\`all\` installs ${all.features} selectable features, ${all.tables} tables, and ${all.routes} routes. Use it only when the caller asks for every feature. \`payvora inspect\` sets \`warning\` when it suggests \`all\` because the host files do not name a product. That suggestion is not a set to install.`,
    '',
    'Selection is runtime only. The import stays `payvora/server`. Core is always on and is not a selectable feature. Tax stays `stripe.tax` and is not a feature. Shared columns stay on core tables. Disabling a feature never drops a table or deletes rows. The decision is [Runtime feature selection](../adr/0022-runtime-feature-selection.md).',
    '',
    'Set `PAYVORA_FEATURES` or `features` to ids or one preset name. `payvora features list --json` prints this registry. Read that output before migrating. After the preset is chosen, read only the sections below that it includes.',
    '',
    '## Which preset',
    '',
    '| Need | Preset |',
    '| --- | --- |',
    ...needRows,
    '',
    'Monthly plans use `saas`. Prepaid credits use `credits-only` or `saas-credits`. Agent-paid APIs use `paid-api`.',
    '',
    '`saas`, `credits-only`, and `saas-credits` do not include `agent-payments`, `credit-drips`, `credit-debt`, or `catalog-versions`. `paid-api` includes `agent-payments` and does not include `credit-drips`, `credit-debt`, or `catalog-versions`. Skip shared payment tokens, MPP, credit drips, clawback, and catalog cohorts until the preset includes that feature.',
    '',
    '## What a preset installs',
    '',
    'Counts include core. `GET /v1/powered-by` is included in the route count and is mounted only when `publicUsageEndpoint.enabled` is true.',
    '',
    '| Preset | Features | Tables | Routes |',
    '| --- | --- | --- | --- |',
    ...presetRows,
    '',
    '## Stripe events by preset',
    '',
    'Subscribe the Stripe destination to every event in the chosen preset. Core events are included. A feature with no Stripe events adds nothing. A feature enabled beside the preset adds the Stripe events from that feature\'s section below. Events that are not in the list are ignored. `payvora features list --json` prints the same events per feature. `payment_intent.*` means `payment_intent.processing`, `payment_intent.succeeded`, `payment_intent.payment_failed`, and `payment_intent.canceled`. `charge.dispute.*` means `charge.dispute.created`, `charge.dispute.updated`, `charge.dispute.closed`, `charge.dispute.funds_reinstated`, and `charge.dispute.funds_withdrawn`.',
    '',
    ...(Object.keys(FEATURE_PRESETS) as FeaturePresetName[]).flatMap((name) => [
      `### \`${name}\``,
      '',
      ...presetWebhookEvents(name).map((event) => `- \`${event}\``),
      '',
    ]),
    '## Enable and disable',
    '',
    '`payvora features enable <ids> --plan` lists tables, routes, Stripe events, config keys, and activation counts. It does not change the database. `--apply` migrates, runs activation, and prints the `PAYVORA_FEATURES` line. On a database that already has data, show `--plan` before `--apply`.',
    '',
    '`payvora features disable <id> --plan` lists live state that blocks disable. It does not drop tables.',
    '',
    'Do not enable `all` unless the caller asks for every feature.',
    '',
    ...sections,
  ].join('\n')
}

export interface SelectionFeature {
  requires: { all: FeatureId[]; any: FeatureId[] }
  tables: number
  routes: number
}

export interface SelectionPreset {
  features: FeatureId[]
  tables: number
  routes: number
}

export interface SelectionDocument {
  ids: FeatureId[]
  presets: Record<FeaturePresetName, SelectionPreset>
  features: Record<FeatureId, SelectionFeature>
  flags: Record<string, string>
}

export function selectionDocument(): SelectionDocument {
  const presets = {} as Record<FeaturePresetName, SelectionPreset>
  for (const name of Object.keys(FEATURE_PRESETS) as FeaturePresetName[]) {
    const counts = presetInstall(name)
    presets[name] = {
      features: [...FEATURE_PRESETS[name]],
      tables: counts.tables,
      routes: counts.routes,
    }
  }
  const features = {} as Record<FeatureId, SelectionFeature>
  for (const id of FEATURE_IDS) {
    const feature = FEATURES[id]
    features[id] = {
      requires: { all: [...feature.requires.all], any: [...feature.requires.any] },
      tables: feature.tables.length,
      routes: feature.routes.length,
    }
  }
  const flags: Record<string, string> = {}
  const claim = (owner: string, names: readonly string[]) => {
    for (const name of names) {
      if (flags[name]) {
        throw new Error(`${name} is owned by ${flags[name]} and ${owner}`)
      }
      flags[name] = owner
    }
  }
  claim('core', CORE_FEATURE.capabilities)
  for (const id of FEATURE_IDS) {
    claim(id, FEATURES[id].capabilities)
  }
  return { ids: [...FEATURE_IDS], presets, features, flags }
}

export function routeOwner(route: string): string | null {
  if (CORE_FEATURE.routes.includes(route)) {
    return 'core'
  }
  for (const id of FEATURE_IDS) {
    if (FEATURES[id].routes.includes(route)) {
      return id
    }
  }
  return null
}

export function webhookOwner(event: string): string | null {
  const match = (pattern: string): boolean => {
    if (pattern === event) {
      return true
    }
    if (pattern.endsWith('*')) {
      return event.startsWith(pattern.slice(0, -1))
    }
    return false
  }
  if (CORE_FEATURE.webhookEvents.some(match)) {
    return 'core'
  }
  for (const id of FEATURE_IDS) {
    if (FEATURES[id].webhookEvents.some(match)) {
      return id
    }
  }
  return null
}

const ERROR_FEATURE: Record<string, string> = {
  MIGRATION_REQUIRED: 'core',
  FEATURES_NOT_CONFIGURED: 'core',
  FEATURES_MISMATCH: 'core',
  FEATURE_DEPENDENCY_MISSING: 'core',
  UNKNOWN_FEATURE: 'core',
  FEATURE_HAS_ACTIVE_STATE: 'core',
  ACTIVATION_INCOMPLETE: 'core',
  UNSUPPORTED_DATABASE: 'core',
  STORAGE_DRIVER_MISSING: 'core',
  INVALID_AMOUNT: 'core',
  INVALID_INPUT: 'core',
  INVALID_OUTPUT: 'core',
  INVALID_CONFIG: 'core',
  TAX_LOCATION_MISSING: 'core',
  TAX_CALCULATION_FAILED: 'core',
  PLAN_NOT_FOUND: 'catalog',
  CATALOG_NOT_FOUND: 'catalog-versions',
  VOUCHER_NOT_FOUND: 'vouchers',
  VOUCHER_EXPIRED: 'vouchers',
  VOUCHER_DISABLED: 'vouchers',
  VOUCHER_REVOKED: 'vouchers',
  VOUCHER_EXHAUSTED: 'vouchers',
  VOUCHER_RECIPIENT_MISMATCH: 'vouchers',
  VOUCHER_ALREADY_REDEEMED: 'vouchers',
  ADDON_NOT_FOUND: 'addons',
  PRICE_NOT_FOUND: 'catalog',
  PACKAGE_NOT_FOUND: 'catalog',
  ACCOUNT_NOT_FOUND: 'core',
  ACCOUNT_BLOCKED: 'core',
  ACCOUNT_REQUIRED: 'core',
  GUEST_NOT_ALLOWED: 'catalog',
  PURCHASE_KIND_INVALID: 'account-purchases',
  PURCHASE_NOT_FOUND: 'account-purchases',
  STRIPE_NOT_CONFIGURED: 'core',
  STRIPE_ERROR: 'core',
  LIVE_MODE_NOT_AUTHORIZED: 'core',
  INSUFFICIENT_CREDITS: 'credits',
  SPENDING_LIMIT_REACHED: 'credits',
  CREDIT_DEBT_OUTSTANDING: 'credit-debt',
  RESERVATION_NOT_FOUND: 'credit-reservations',
  RESERVATION_SETTLED: 'credit-reservations',
  INSUFFICIENT_CREDITS_RECOVERABLE: 'auto-top-up',
  TOP_UP_NOT_CONFIGURED: 'auto-top-up',
  AUTO_TOP_UP_NOT_ALLOWED: 'auto-top-up',
  CREDIT_PACK_PURCHASE_NOT_ALLOWED: 'account-purchases',
  CURRENCY_NOT_AVAILABLE: 'catalog',
  WEBHOOK_SIGNATURE_INVALID: 'core',
  WEBHOOK_SECRET_MISSING: 'core',
  DISCOUNT_NOT_FOUND: 'discounts',
  DISCOUNT_INACTIVE: 'discounts',
  DISCOUNT_EXPIRED: 'discounts',
  DISCOUNT_ALREADY_USED: 'discounts',
  DISCOUNT_CODE_NOT_APPLICABLE: 'discounts',
  INVALID_SUBSCRIPTION_CHANGE: 'subscriptions',
  SUBSCRIPTION_PAST_DUE: 'credits',
  SUBSCRIPTION_PAUSED: 'credits',
  PAUSE_NOT_ALLOWED: 'subscriptions',
  SAVE_OFFER_COOLDOWN: 'subscriptions',
  CURRENCY_MISMATCH: 'discounts',
  TRIAL_NOT_ALLOWED: 'trials',
  CARD_DECLINED: 'core',
  NO_SCHEDULED_DOWNGRADE: 'subscriptions',
  ADMIN_REQUIRED: 'core',
  NOT_OWNER: 'core',
  UNAUTHORIZED: 'core',
  QUOTE_NOT_FOUND: 'guest-orders',
  QUOTE_EXPIRED: 'guest-orders',
  QUOTE_CONSUMED: 'guest-orders',
  BUDGET_EXCEEDED: 'guest-orders',
  ORDER_NOT_FOUND: 'guest-orders',
  ORDER_NOT_CANCELABLE: 'guest-orders',
  CHANNEL_CONFLICT: 'guest-orders',
  CHANNEL_UNAVAILABLE: 'core',
  PAYMENT_PENDING: 'core',
  ACTION_REQUIRED: 'core',
  TOKEN_EXPIRED: 'agent-payments',
  TOKEN_INVALID: 'agent-payments',
  SPT_AMOUNT_EXCEEDED: 'agent-payments',
  IDEMPOTENCY_CONFLICT: 'core',
  SERVICE_NOT_FOUND: 'guest-orders',
  HANDLER_NOT_REGISTERED: 'guest-orders',
  RESULT_NOT_READY: 'guest-orders',
  REFUND_EXCEEDS_PAYMENT: 'core',
  DISPUTE_OPEN: 'core',
  CHALLENGE_NOT_FOUND: 'agent-payments',
  FEATURE_NOT_AVAILABLE: 'core',
  FEATURE_NOT_ENABLED: 'core',
}

export function errorFeature(code: string): string | null {
  return ERROR_FEATURE[code] ?? null
}

export function commandFeature(command: string): string {
  if (command.startsWith('catalog ')) {
    return 'catalog'
  }
  if (command.startsWith('buy ')) {
    return 'guest-orders'
  }
  if (command === 'mcp') {
    return 'guest-orders'
  }
  return 'core'
}

const METHOD_OVERRIDE: Record<string, string> = {
  'catalog.upsertPlanOveragePrice': 'metered-overage',
  'catalog.upsertPlanTopUp': 'auto-top-up',
  'catalog.upsertAddon': 'addons',
  'catalog.listAddons': 'addons',
  'catalog.syncAddon': 'addons',
  'credits.tryDebitWithAutoTopUp': 'auto-top-up',
  'credits.reserve': 'credit-reservations',
  'credits.capture': 'credit-reservations',
  'credits.release': 'credit-reservations',
  'credits.expireDueReservations': 'credit-reservations',
  'credits.processDueDrips': 'credit-drips',
  'subscriptions.updateSeats': 'seats',
  'subscriptions.attachAddon': 'addons',
  'subscriptions.updateAddonQuantity': 'addons',
  'subscriptions.detachAddon': 'addons',
  'checkout.createSubscription': 'subscriptions',
  'checkout.createCreditPackage': 'account-purchases',
  'checkout.createOneTime': 'account-purchases',
  'accounts.updateSettings': 'subscriptions',
  'accounts.setSpendingLimit': 'credits',
  'accounts.getSpendingLimitUsage': 'credits',
  'accounts.expireDueManualPlans': 'custom-contracts',
  'portal.createSession': 'subscriptions',
  'admin.grantCredits': 'credits',
  'admin.adjustCredits': 'credits',
  'admin.createCustomContract': 'custom-contracts',
  'admin.assignManualPlan': 'custom-contracts',
  'admin.updateManualPlanExpiry': 'custom-contracts',
  'admin.changePlan': 'subscriptions',
  'admin.clearPastDue': 'subscriptions',
  'admin.forgiveCreditDebt': 'credit-debt',
  'orders.paySpt': 'agent-payments',
  'orders.payMpp': 'agent-payments',
  'buyer.paySpt': 'agent-payments',
  'buyer.payMpp': 'agent-payments',
  'buyer.payCreditPackage': 'account-purchases',
  'buyer.paySubscription': 'account-purchases',
  'buyer.listPlans': 'catalog',
  'buyer.listCreditPackages': 'catalog',
  'buyer.listOneTimePrices': 'catalog',
  'buyer.getAccount': 'core',
  'buyer.paymentCapabilities': 'core',
  'defineService': 'guest-orders',
  'seedStarterCatalog': 'catalog',
  'createBuyer': 'guest-orders',
  'createMcpServer': 'guest-orders',
  'serveMcp': 'guest-orders',
}

const NAMESPACE_FEATURE: Record<string, string> = {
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
  payvora: 'core',
  server: 'core',
  http: 'core',
  mcp: 'guest-orders',
  testing: 'core',
  manifest: 'core',
  stripe: 'core',
}

export function methodFeature(qualified: string): string {
  const override = METHOD_OVERRIDE[qualified]
  if (override) {
    return override
  }
  const namespace = qualified.includes('.') ? qualified.slice(0, qualified.indexOf('.')) : qualified
  return NAMESPACE_FEATURE[namespace] ?? 'core'
}

export interface MethodMarker {
  name: string
  feature: string
}

export function methodMarkers(srcRoot: string): MethodMarker[] {
  const found = new Map<string, string>()
  const add = (namespace: string, name: string) => {
    const qualified = namespace ? `${namespace}.${name}` : name
    found.set(qualified, methodFeature(qualified))
  }
  const modules = join(srcRoot, 'server/modules')
  for (const file of readdirSync(modules)) {
    if (!file.endsWith('.ts')) {
      continue
    }
    let namespace = file.slice(0, -3)
    const text = readFileSync(join(modules, file), 'utf8')
    for (const line of text.split('\n')) {
      const factory = line.match(/^export function (create[A-Za-z0-9]+)/)
      const factoryName = factory?.[1]
      if (factoryName) {
        const body = factoryName.slice('create'.length)
        namespace = body.charAt(0).toLowerCase() + body.slice(1)
      }
      const method = line.match(/^ {4}([A-Za-z][A-Za-z0-9]*): (?:async )?\(/)
      const name = method?.[1]
      if (name) {
        add(namespace, name)
      }
    }
  }
  add('events', 'on')
  add('events', 'off')
  add('outbox', 'processBatch')
  add('outbox', 'listDeadLetters')
  add('outbox', 'replay')
  add('services', 'list')
  add('services', 'get')
  add('admin', 'prune')
  const payvora = readFileSync(join(srcRoot, 'server/payvora.ts'), 'utf8')
  for (const match of payvora.matchAll(/^ {2}(?!private )(?:async )?(?:static async )?([A-Za-z][A-Za-z0-9]*)(?:<[^>\n]+>)?\(/gm)) {
    const name = match[1]
    if (name && name !== 'constructor') {
      add('payvora', name)
    }
  }
  const entries: Array<[string, string]> = [
    ['server', 'server/index.ts'],
    ['http', 'http/index.ts'],
    ['buyer', 'buyer/index.ts'],
    ['mcp', 'mcp/index.ts'],
    ['testing', 'testing/index.ts'],
    ['manifest', 'manifest/index.ts'],
    ['stripe', 'stripe/index.ts'],
  ]
  for (const [namespace, file] of entries) {
    const text = readFileSync(join(srcRoot, file), 'utf8')
    for (const match of text.matchAll(/export \{([^}]+)\}/g)) {
      const body = match[1] ?? ''
      for (const part of body.split(',')) {
        const name = part.trim().split(/\s+as\s+/).pop()?.trim()
        if (name) {
          add(namespace, name)
        }
      }
    }
    for (const match of text.matchAll(/export (?:async )?(?:function|class|const) ([A-Za-z][A-Za-z0-9]*)/g)) {
      const name = match[1]
      if (name) {
        add(namespace, name)
      }
    }
  }
  const buyer = readFileSync(join(srcRoot, 'buyer/client.ts'), 'utf8')
  for (const match of buyer.matchAll(/^ {4}([A-Za-z][A-Za-z0-9]*):/gm)) {
    const name = match[1]
    if (name) {
      add('buyer', name)
    }
  }
  return [...found.entries()].sort(([left], [right]) => left.localeCompare(right)).map(([name, feature]) => ({ name, feature }))
}

export function renderMethodTable(srcRoot: string): string {
  const rows = methodMarkers(srcRoot).map((marker) => `| \`${marker.name}\` | ${marker.feature} |`)
  return ['| Method | Feature |', '| --- | --- |', ...rows].join('\n')
}
