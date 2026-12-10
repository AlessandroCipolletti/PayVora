import { AsyncLocalStorage } from 'node:async_hooks'
import { PayvoraError } from '../errors.js'
import { checkValue, type Schema } from './schema.js'

export type Operation = {
  args: Array<{ schema: Schema; optional?: boolean }>
  output: Schema
}

export type ContractNode = Operation | { [key: string]: ContractNode }

const stripeDepth = new AsyncLocalStorage<boolean>()

export function isOperation(value: ContractNode | undefined): value is Operation {
  return Boolean(value) && typeof value === 'object' && 'args' in value && 'output' in value && Array.isArray(value.args)
}

export function guardApi<T extends Record<string, unknown>>(api: T, contracts: Record<string, ContractNode>, path = ''): T {
  const wrapped: Record<string, unknown> = {}
  for (const key of Object.keys(api)) {
    const value = api[key]
    const here = path ? `${path}.${key}` : key
    const contract = contracts[key]
    if (typeof value === 'function') {
      if (!isOperation(contract)) {
        throw new PayvoraError('INVALID_OUTPUT', { field: here }, `${here} has no input and output check`)
      }
      wrapped[key] = wrap(value as (...args: unknown[]) => unknown, contract)
      continue
    }
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      if (!contract || isOperation(contract)) {
        throw new PayvoraError('INVALID_OUTPUT', { field: here }, `${here} has no input and output check`)
      }
      wrapped[key] = guardApi(value as Record<string, unknown>, contract, here)
      continue
    }
    wrapped[key] = value
  }
  return wrapped as T
}

export function installStripeChecks(port: object, contracts: Record<string, Operation>): void {
  const target = port as Record<string, unknown>
  for (const [name, contract] of Object.entries(contracts)) {
    const original = target[name]
    if (typeof original !== 'function') {
      throw new PayvoraError('INVALID_OUTPUT', { field: name }, `${name} has no Stripe port method`)
    }
    target[name] = function (this: object, ...args: unknown[]) {
      if (stripeDepth.getStore()) {
        return (original as (...inner: unknown[]) => unknown).apply(this, args)
      }
      return stripeDepth.run(true, () => callChecked(original as (...inner: unknown[]) => unknown, contract, args, this))
    }
  }
}

function wrap(fn: (...args: unknown[]) => unknown, contract: Operation): (...args: unknown[]) => unknown {
  return (...args: unknown[]) => callChecked(fn, contract, args)
}

function callChecked(fn: (...args: unknown[]) => unknown, contract: Operation, args: unknown[], thisArg?: object): unknown {
  const run = () => {
    const parsed = parseArgs(contract, args)
    const result = fn.apply(thisArg, parsed)
    if (isPromise(result)) {
      return result.then((value) => checkValue(contract.output, value, 'result', 'output'))
    }
    return checkValue(contract.output, result, 'result', 'output')
  }
  if (fn.constructor?.name === 'AsyncFunction') {
    try {
      return Promise.resolve(run())
    } catch (error) {
      return Promise.reject(error)
    }
  }
  return run()
}

function parseArgs(contract: Operation, args: unknown[]): unknown[] {
  const supplied = trimUndefined(args)
  if (supplied.length > contract.args.length) {
    throw new PayvoraError(
      'INVALID_INPUT',
      { field: 'input', expected: `${contract.args.length} arguments`, receivedType: 'arguments', received: supplied.length },
      `input must have ${contract.args.length} arguments, received ${supplied.length}`,
    )
  }
  return contract.args.map((spec, index) => {
    if (index >= supplied.length) {
      if (spec.optional) {
        return undefined
      }
      return checkValue(spec.schema, undefined)
    }
    if (supplied[index] === undefined && spec.optional) {
      return undefined
    }
    return checkValue(spec.schema, supplied[index])
  })
}

function trimUndefined(args: unknown[]): unknown[] {
  const copy = [...args]
  while (copy.length > 0 && copy[copy.length - 1] === undefined) {
    copy.pop()
  }
  return copy
}

function isPromise(value: unknown): value is Promise<unknown> {
  return Boolean(value) && typeof value === 'object' && typeof (value as Promise<unknown>).then === 'function'
}
