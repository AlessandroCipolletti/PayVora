import { configValidateCommand, doctorCommand, initCommand, inspectCommand } from '../cli/commands.js'

export function inspectProject(cwd?: string) {
  return inspectCommand(cwd)
}

export function planIntegration(input: { cwd?: string; recipe?: 'nest' | 'next' | 'node'; features?: string; preset?: string } = {}) {
  return initCommand({ cwd: input.cwd, recipe: input.recipe, features: input.features, preset: input.preset, dryRun: true, apply: false })
}

export function validateIntegration(env: NodeJS.ProcessEnv = process.env) {
  return configValidateCommand(env)
}

export function getDiagnostics(env: NodeJS.ProcessEnv = process.env) {
  return doctorCommand(env)
}
