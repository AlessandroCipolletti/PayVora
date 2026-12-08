import { docsCommand, doctorCommand, infoCommand, initCommand, inspectCommand, migrateCommand, migrateStatusCommand, reconcileCommand } from './commands.js'

function flag(argv: string[], name: string): boolean {
  return argv.includes(name)
}

function option(argv: string[], name: string): string | undefined {
  const index = argv.indexOf(name)
  return index >= 0 ? argv[index + 1] : undefined
}

export async function main(argv: string[]): Promise<number> {
  const args = argv.slice(2)
  const command = args[0] ?? 'info'
  const json = flag(args, '--json') || command !== 'docs'
  try {
    if (command === 'info') return print(await infoCommand(), 0, json)
    if (command === 'doctor') {
      const report = await doctorCommand()
      return print(report, report.ok ? 0 : 1, json)
    }
    if (command === 'migrate' && args[1] === 'status') return print(await migrateStatusCommand(), 0, json)
    if (command === 'migrate') return print(await migrateCommand(), 0, json)
    if (command === 'inspect') return print(await inspectCommand(option(args, '--cwd')), 0, json)
    if (command === 'init') {
      return print(
        await initCommand({ cwd: option(args, '--cwd'), dryRun: !flag(args, '--apply'), apply: flag(args, '--apply') }),
        0,
        json,
      )
    }
    if (command === 'docs') return print(docsCommand(option(args, '--topic') ?? 'configuration'), 0, flag(args, '--json'))
    if (command === 'reconcile') return print(await reconcileCommand(process.env, { apply: flag(args, '--apply') }), 0, json)
    if (command === 'manifest') return print((await import('../manifest/index.js')).readManifest(), 0, true)
    if (command === '--help' || command === 'help') {
      console.log(
        'payvora info|doctor|migrate|migrate status|inspect|init|docs|reconcile|manifest [--json] [--apply] [--cwd dir] [--topic name]',
      )
      return 0
    }
    return print({ code: 'INVALID_INPUT', message: `Unknown command ${command}` }, 1, true)
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Command failed'
    const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : 'INVALID_INPUT'
    return print({ code, message }, 1, true)
  }
}

function print(value: unknown, code: number, asJson: boolean): number {
  if (asJson) console.log(JSON.stringify(value, null, 2))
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
