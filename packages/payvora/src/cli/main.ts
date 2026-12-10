import { buyCommand, catalogCommand, configValidateCommand, discoveryExportCommand, docsCommand, doctorCommand, featuresDisableCommand, featuresEnableCommand, featuresListCommand, featuresListText, infoCommand, initCommand, inspectCommand, migrateCommand, migratePlanCommand, migrateStatusCommand, pruneCommand, reconcileCommand, scenarioCommand, workerCommand } from './commands.js'
import { serveMcp } from '../mcp/stdio.js'
import { checkInput, checkOutput, integerQuery, jsonValue } from '../validation/schema.js'

function flag(argv: string[], name: string): boolean {
  return argv.includes(name)
}

function option(argv: string[], name: string): string | undefined {
  const index = argv.indexOf(name)
  return index >= 0 ? argv[index + 1] : undefined
}

const HELP = [
  'payvora info|doctor|migrate|migrate status|migrate plan|features list|features enable|features disable|inspect|init|docs|reconcile|prune|worker run|manifest|config validate|discovery export|test|buy|catalog|mcp',
  'Flags: --json --apply --features <ids> --preset <name> --grant-now --enable-tax-on-existing-subscriptions --force --once --dry-run --register module --recipe nest|next|node --cwd dir --topic name --scenario name --base-url url',
  '--enable-tax-on-existing-subscriptions enables automatic tax on subscriptions that do not already have it. Exclusive prices can change what existing customers pay.',
  'Buy flags: --access-token --account-token --account-id --token --credential --service-id --one-time-price-id --package-id --plan-id --channel --billing-interval --currency --quote-id --order-id --idempotency-key --success-url --cancel-url --challenge-id --reason --amount-minor --input json',
  'Catalog: upsert-plan|upsert-pack|upsert-one-time|set-price|sync --all|seed --starter',
].join('\n')

export async function main(argv: string[]): Promise<number> {
  const args = argv.slice(2)
  const command = args[0] ?? 'info'
  const featureFlag = option(args, '--features')
  const env = featureFlag ? { ...process.env, PAYVORA_FEATURES: featureFlag } : process.env
  const json = flag(args, '--json') || (command !== 'docs' && command !== 'mcp')
  try {
    if (command === 'info') return print(await infoCommand(), 0, json)
    if (command === 'doctor') {
      const report = await doctorCommand(env)
      return print(report, report.ok ? 0 : 1, json)
    }
    if (command === 'migrate' && args[1] === 'status') return print(await migrateStatusCommand(env), 0, json)
    if (command === 'migrate' && args[1] === 'plan') return print(await migratePlanCommand(env), 0, json)
    if (command === 'migrate') return print(await migrateCommand(env), 0, json)
    if (command === 'features' && args[1] === 'list') {
      if (!flag(args, '--json')) {
        console.log(featuresListText())
        return 0
      }
      return print(featuresListCommand(), 0, true)
    }
    if (command === 'features' && args[1] === 'enable') {
      return print(await featuresEnableCommand(env, positionals(args.slice(2)), { apply: flag(args, '--apply'), grantNow: flag(args, '--grant-now') }), 0, json)
    }
    if (command === 'features' && args[1] === 'disable') {
      return print(await featuresDisableCommand(env, positionals(args.slice(2))[0] ?? '', { apply: flag(args, '--apply') }), 0, json)
    }
    if (command === 'inspect') return print(await inspectCommand(option(args, '--cwd')), 0, json)
    if (command === 'init') {
      const recipe = option(args, '--recipe')
      const selected = recipe === 'nest' || recipe === 'next' || recipe === 'node' ? recipe : undefined
      if (recipe && !selected) return print({ code: 'INVALID_INPUT', message: 'recipe must be nest, next, or node' }, 1, true)
      return print(await initCommand({ cwd: option(args, '--cwd'), dryRun: !flag(args, '--apply'), apply: flag(args, '--apply'), force: flag(args, '--force'), seed: flag(args, '--apply'), recipe: selected, features: option(args, '--features'), preset: option(args, '--preset'), env }), 0, json)
    }
    if (command === 'worker' && args[1] === 'run') {
      const result = await workerCommand(env, { once: flag(args, '--once'), register: option(args, '--register') })
      const failed = Boolean(result && typeof result === 'object' && 'ok' in result && (result as { ok?: boolean }).ok === false)
      return print(result, failed ? 1 : 0, json)
    }
    if (command === 'catalog') {
      const rawInput = option(args, '--input')
      const result = await catalogCommand(args[1] ?? '', env, rawInput ? objectInput(rawInput) : undefined, { all: flag(args, '--all'), starter: flag(args, '--starter'), planId: option(args, '--plan'), packageId: option(args, '--package'), offerId: option(args, '--offer') })
      const failed = Boolean(result && typeof result === 'object' && 'ok' in result && (result as { ok?: boolean }).ok === false)
      return print(result, failed ? 1 : 0, json)
    }
    if (command === 'docs') return print(docsCommand(option(args, '--topic') ?? 'configuration'), 0, flag(args, '--json'))
    if (command === 'reconcile') return print(await reconcileCommand(env, { apply: flag(args, '--apply'), enableTaxOnExistingSubscriptions: flag(args, '--enable-tax-on-existing-subscriptions') }), 0, json)
    if (command === 'prune') return print(await pruneCommand(env, { dryRun: flag(args, '--dry-run') }), 0, json)
    if (command === 'manifest') return print((await import('../manifest/index.js')).readManifest(), 0, true)
    if (command === 'config' && args[1] === 'validate') {
      const report = configValidateCommand(env)
      return print(report, report.ok ? 0 : 1, json)
    }
    if (command === 'discovery' && args[1] === 'export') return print(await discoveryExportCommand(env), 0, json)
    if (command === 'test') {
      const name = option(args, '--scenario')
      if (!name) return print({ code: 'INVALID_INPUT', message: 'Missing --scenario' }, 1, true)
      return print(await scenarioCommand(name), 0, json)
    }
    if (command === 'buy') {
      const result = await buyFromArgs(args)
      const failed = Boolean(result && typeof result === 'object' && 'ok' in result && (result as { ok?: boolean }).ok === false)
      return print(result, failed ? 1 : 0, json)
    }
    if (command === 'mcp') {
      await serveMcp(env, option(args, '--register'))
      return 0
    }
    if (command === '--help' || command === 'help') {
      console.log(HELP)
      return 0
    }
    return print({ code: 'INVALID_INPUT', message: `Unknown command ${command}` }, 1, true)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Command failed'
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'INVALID_INPUT'
    return print({ code, message }, 1, true)
  }
}

async function buyFromArgs(args: string[]) {
  const rawInput = option(args, '--input')
  return buyCommand({
    action: args[1] ?? '',
    baseUrl: option(args, '--base-url') ?? process.env.PAYVORA_BUYER_BASE_URL,
    accessToken: option(args, '--access-token') ?? process.env.PAYVORA_ORDER_ACCESS_TOKEN,
    token: option(args, '--token') ?? process.env.PAYVORA_SPT_TOKEN,
    credential: option(args, '--credential') ?? process.env.PAYVORA_PAYMENT_CREDENTIAL,
    serviceId: option(args, '--service-id'),
    quoteId: option(args, '--quote-id'),
    orderId: option(args, '--order-id'),
    idempotencyKey: option(args, '--idempotency-key'),
    successUrl: option(args, '--success-url'),
    cancelUrl: option(args, '--cancel-url'),
    challengeId: option(args, '--challenge-id'),
    reason: option(args, '--reason'),
    oneTimePriceId: option(args, '--one-time-price-id'),
    currency: option(args, '--currency'),
    accountId: option(args, '--account-id'),
    accountToken: option(args, '--account-token'),
    packageId: option(args, '--package-id'),
    planId: option(args, '--plan-id'),
    channel: option(args, '--channel'),
    billingInterval: option(args, '--billing-interval'),
    amountMinor: integerQuery('amountMinor', option(args, '--amount-minor') ?? null),
    input: rawInput ? objectInput(rawInput) : undefined,
  })
}

function positionals(argv: string[]): string[] {
  const valued = new Set(['--features', '--preset'])
  const values: string[] = []
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index] ?? ''
    if (token.startsWith('--')) {
      if (valued.has(token)) {
        index += 1
      }
      continue
    }
    values.push(token)
  }
  return values
}

function objectInput(raw: string): Record<string, unknown> {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Invalid JSON'
    checkInput({ kind: 'object', fields: {}, open: true }, raw, 'input')
    throw new Error(message)
  }
  return checkInput({ kind: 'object', fields: {}, open: true }, parsed, 'input') as Record<string, unknown>
}

function print(value: unknown, code: number, asJson: boolean): number {
  if (asJson) {
    checkOutput(jsonValue, value)
    console.log(JSON.stringify(value, null, 2))
  }
  else {
    console.log(
      typeof value === 'object' && value && 'markdown' in value
        ? String((value as { markdown?: string }).markdown ?? '')
        : JSON.stringify(value, null, 2),
    )
  }
  return code
}

const entry = process.argv[1] ? process.argv[1].replaceAll('\\', '/') : ''
if (entry.endsWith('/cli/main.ts') || entry.endsWith('/cli/main.js')) {
  main(process.argv).then((code) => {
    process.exitCode = code
  })
}
