import { PayvoraError } from '../errors.js'

export type Schema =
  | { readonly kind: 'string'; readonly secret?: boolean }
  | { readonly kind: 'boolean' }
  | { readonly kind: 'integer' }
  | { readonly kind: 'number' }
  | { readonly kind: 'enum'; readonly values: readonly string[] }
  | { readonly kind: 'nullable'; readonly schema: Schema }
  | { readonly kind: 'array'; readonly items: Schema }
  | { readonly kind: 'record'; readonly values: Schema; readonly secret?: boolean }
  | { readonly kind: 'json' }
  | { readonly kind: 'function' }
  | { readonly kind: 'void' }
  | { readonly kind: 'object'; readonly fields: Readonly<Record<string, Field>>; readonly open?: boolean }
  | { readonly kind: 'union'; readonly options: readonly Schema[] }

export type Field = { readonly schema: Schema; readonly required?: boolean }

type Mode = 'input' | 'output'

const SECRET_NAMES = new Set([
  'accessToken',
  'accountToken',
  'sharedPaymentToken',
  'shared_payment_token',
  'paymentCredential',
  'token',
  'credential',
  'signature',
  'secret',
  'webhookSecret',
  'secretKey',
  'clientSecret',
])

export type Infer<S> = S extends { kind: 'string' }
  ? string
  : S extends { kind: 'boolean' }
    ? boolean
    : S extends { kind: 'integer' }
      ? number
      : S extends { kind: 'number' }
        ? number
        : S extends { kind: 'enum'; values: readonly (infer V)[] }
          ? V
          : S extends { kind: 'nullable'; schema: infer T extends Schema }
            ? Infer<T> | null
            : S extends { kind: 'array'; items: infer T extends Schema }
              ? Infer<T>[]
              : S extends { kind: 'record'; values: infer T extends Schema }
                ? Record<string, Infer<T>>
                : S extends { kind: 'json' }
                  ? unknown
                  : S extends { kind: 'function' }
                    ? (...args: never[]) => unknown
                    : S extends { kind: 'void' }
                      ? void
                      : S extends { kind: 'object'; fields: infer F }
                        ? ObjectInfer<F>
                        : S extends { kind: 'union'; options: readonly (infer T extends Schema)[] }
                          ? Infer<T>
                          : never

type ObjectInfer<F> = F extends Readonly<Record<string, Field>>
  ? { [K in keyof F as F[K] extends { required: true } ? K : never]: F[K] extends Field ? Infer<F[K]['schema']> : never } & {
      [K in keyof F as F[K] extends { required: true } ? never : K]?: F[K] extends Field ? Infer<F[K]['schema']> : never
    }
  : never

export function checkValue(schema: Schema, value: unknown, field = '', mode: 'input' | 'output' = 'input'): unknown {
  walk(schema, value, field, mode)
  return value
}

type Checked<S> = Schema extends S ? unknown : Infer<S>

export function checkInput<S extends Schema>(schema: S, value: unknown, field = ''): Checked<S> {
  checkValue(schema, value, field, 'input')
  return value as Checked<S>
}

export function checkOutput<S extends Schema>(schema: S, value: unknown, field = ''): Checked<S> {
  checkValue(schema, value, field, 'output')
  return value as Checked<S>
}

export const jsonValue = { kind: 'json' } as const
export const voidValue = { kind: 'void' } as const

export function read<S extends Schema>(schema: S, body: unknown, extra: Record<string, unknown> = {}): Checked<S> {
  if (body === undefined || body === null) {
    return checkInput(schema, extra)
  }
  if (typeof body !== 'object' || Array.isArray(body)) {
    return checkInput(schema, body)
  }
  return checkInput(schema, { ...(body as Record<string, unknown>), ...extra })
}

export function integerQuery(name: string, value: string | null): number | undefined {
  if (value === null || value === '') {
    return undefined
  }
  if (!/^-?\d+$/.test(value)) {
    throw failure('input', name, 'an integer', 'string', value, false)
  }
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed)) {
    throw failure('input', name, 'an integer', 'string', value, false)
  }
  return parsed
}

export function assertJson(value: unknown): void {
  walk({ kind: 'json' }, value, 'result', 'output')
}

export function checkJsonSchema(schema: Record<string, unknown>, value: unknown, path = ''): void {
  if (schema.type !== 'object') {
    return
  }
  if (!isPlainObject(value)) {
    throw failure('input', path || 'input', 'an object', receivedType(value), value, false)
  }
  const record = value as Record<string, unknown>
  const required = Array.isArray(schema.required) ? schema.required.filter((key): key is string => typeof key === 'string') : []
  for (const key of required) {
    if (!(key in record) || record[key] === undefined) {
      const property = propertySchema(schema, key)
      throw failure('input', join(path, key), expectedPhrase(property), 'missing', undefined, true)
    }
  }
  const properties = isPlainObject(schema.properties) ? schema.properties : {}
  if (schema.additionalProperties === false) {
    for (const key of Object.keys(record)) {
      if (!Object.prototype.hasOwnProperty.call(properties, key)) {
        throw failure('input', join(path, key), 'no extra fields', receivedType(record[key]), record[key], false)
      }
    }
  }
  for (const [key, property] of Object.entries(properties)) {
    if (!(key in record) || record[key] === undefined || !isPlainObject(property)) {
      continue
    }
    checkJsonProperty(property, record[key], join(path, key))
  }
}

function checkJsonProperty(property: Record<string, unknown>, value: unknown, path: string): void {
  if (Array.isArray(property.enum)) {
    const values = property.enum.filter((item): item is string => typeof item === 'string')
    if (typeof value !== 'string' || !values.includes(value)) {
      throw failure('input', path, `one of ${values.join(', ')}`, receivedType(value), value, false)
    }
  }
  const type = typeof property.type === 'string' ? property.type : ''
  if (type === 'string' && typeof value !== 'string') {
    throw failure('input', path, 'a string', receivedType(value), value, false)
  }
  if (type === 'string' && typeof property.maxLength === 'number' && typeof value === 'string' && value.length > property.maxLength) {
    throw failure('input', path, `a string of at most ${property.maxLength} characters`, 'string', value, false)
  }
  if (type === 'integer' && !isInteger(value)) {
    throw failure('input', path, 'an integer', receivedType(value), value, false)
  }
  if (type === 'number' && (typeof value !== 'number' || !Number.isFinite(value))) {
    throw failure('input', path, 'a number', receivedType(value), value, false)
  }
  if (type === 'boolean' && typeof value !== 'boolean') {
    throw failure('input', path, 'a boolean', receivedType(value), value, false)
  }
  if (type === 'object') {
    checkJsonSchema(property, value, path)
  }
  if (type === 'array') {
    if (!Array.isArray(value)) {
      throw failure('input', path, 'an array', receivedType(value), value, false)
    }
    if (isPlainObject(property.items)) {
      value.forEach((item, index) => checkJsonProperty(property.items as Record<string, unknown>, item, `${path}.${index}`))
    }
  }
}

function propertySchema(schema: Record<string, unknown>, key: string): Record<string, unknown> | undefined {
  if (!isPlainObject(schema.properties)) {
    return undefined
  }
  const property = schema.properties[key]
  return isPlainObject(property) ? property : undefined
}

function expectedPhrase(property: Record<string, unknown> | undefined): string {
  if (!property) {
    return 'a value'
  }
  if (Array.isArray(property.enum)) {
    return `one of ${property.enum.filter((item) => typeof item === 'string').join(', ')}`
  }
  if (property.type === 'integer') {
    return 'an integer'
  }
  if (property.type === 'object') {
    return 'an object'
  }
  if (property.type === 'array') {
    return 'an array'
  }
  if (property.type === 'string') {
    return 'a string'
  }
  if (property.type === 'boolean') {
    return 'a boolean'
  }
  if (property.type === 'number') {
    return 'a number'
  }
  return 'a value'
}

function walk(schema: Schema, value: unknown, path: string, mode: Mode): void {
  if (schema.kind === 'union') {
    const viable = schema.options.filter((option) => optionMatches(option, value))
    const choices = viable.length > 0 ? viable : schema.options
    const failures: PayvoraError[] = []
    for (const option of choices) {
      try {
        walk(option, value, path, mode)
        return
      } catch (error) {
        if (!(error instanceof PayvoraError)) {
          throw error
        }
        failures.push(error)
      }
    }
    const preferred = failures[0]
    if (preferred) {
      throw preferred
    }
    throw failure(mode, path || rootName(mode), 'a matching value', receivedType(value), value, false)
  }
  if (schema.kind === 'nullable') {
    if (value === null) {
      return
    }
    walk(schema.schema, value, path, mode)
    return
  }
  if (schema.kind === 'void') {
    if (value !== undefined) {
      throw failure(mode, path || rootName(mode), 'nothing', receivedType(value), value, false)
    }
    return
  }
  if (schema.kind === 'json') {
    walkJson(value, path || rootName(mode), mode)
    return
  }
  if (schema.kind === 'function') {
    if (typeof value !== 'function') {
      throw failure(mode, path || rootName(mode), 'a function', receivedType(value), value, true)
    }
    return
  }
  if (schema.kind === 'string') {
    if (typeof value !== 'string') {
      throw failure(mode, path || rootName(mode), 'a string', receivedType(value), value, schema.secret === true || secretPath(path))
    }
    return
  }
  if (schema.kind === 'boolean') {
    if (typeof value !== 'boolean') {
      throw failure(mode, path || rootName(mode), 'a boolean', receivedType(value), value, false)
    }
    return
  }
  if (schema.kind === 'integer') {
    if (!isInteger(value)) {
      throw failure(mode, path || rootName(mode), 'an integer', receivedType(value), value, false)
    }
    return
  }
  if (schema.kind === 'number') {
    if (typeof value !== 'number' || !Number.isFinite(value)) {
      throw failure(mode, path || rootName(mode), 'a number', receivedType(value), value, false)
    }
    return
  }
  if (schema.kind === 'enum') {
    if (typeof value !== 'string' || !schema.values.includes(value)) {
      throw failure(mode, path || rootName(mode), `one of ${schema.values.join(', ')}`, receivedType(value), value, false)
    }
    return
  }
  if (schema.kind === 'array') {
    if (!Array.isArray(value)) {
      throw failure(mode, path || rootName(mode), 'an array', receivedType(value), value, false)
    }
    value.forEach((item, index) => walk(schema.items, item, `${path || rootName(mode)}.${index}`, mode))
    return
  }
  if (schema.kind === 'record') {
    if (!isPlainObject(value)) {
      throw failure(mode, path || rootName(mode), 'an object', receivedType(value), value, schema.secret === true)
    }
    for (const [key, item] of Object.entries(value)) {
      walk(schema.values, item, join(path, key), mode)
    }
    return
  }
  if (!isPlainObject(value)) {
    throw failure(mode, path || rootName(mode), 'an object', receivedType(value), value, false)
  }
  const record = value
  for (const [key, field] of Object.entries(schema.fields)) {
    if (!(key in record) || record[key] === undefined) {
      if (field.required) {
        throw failure(mode, join(path, key), label(field.schema), 'missing', undefined, true)
      }
      continue
    }
    walk(field.schema, record[key], join(path, key), mode)
  }
  if (mode === 'input' && schema.open !== true) {
    for (const key of Object.keys(record)) {
      if (!Object.prototype.hasOwnProperty.call(schema.fields, key)) {
        throw failure(mode, join(path, key), 'no extra fields', receivedType(record[key]), record[key], secretPath(key))
      }
    }
  }
}

function walkJson(value: unknown, path: string, mode: Mode): void {
  if (value === undefined) {
    if (path === rootName(mode) || path === '') {
      throw failure(mode, path || rootName(mode), 'a JSON value', 'undefined', undefined, true)
    }
    return
  }
  if (value === null || typeof value === 'string' || typeof value === 'boolean') {
    return
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw failure(mode, path, 'a finite number', receivedType(value), value, false)
    }
    return
  }
  if (typeof value === 'bigint' || typeof value === 'function' || typeof value === 'symbol') {
    throw failure(mode, path, 'a JSON value', receivedType(value), value, true)
  }
  if (Array.isArray(value)) {
    value.forEach((item, index) => walkJson(item, `${path}.${index}`, mode))
    return
  }
  if (!isPlainObject(value)) {
    throw failure(mode, path, 'a JSON value', receivedType(value), value, true)
  }
  for (const [key, item] of Object.entries(value)) {
    if (item === undefined) {
      continue
    }
    walkJson(item, join(path, key), mode)
  }
}

function failure(mode: Mode, field: string, expected: string, type: string, value: unknown, omitValue: boolean): PayvoraError {
  const name = field || rootName(mode)
  const secret = omitValue || secretPath(name)
  const shown = secret || type === 'missing' ? '' : ` (${shownValue(value)})`
  const received = type === 'string' ? 'a string' : type === 'number' ? 'a number' : type === 'boolean' ? 'a boolean' : type === 'array' ? 'an array' : type === 'object' ? 'an object' : type === 'null' ? 'null' : type === 'missing' ? 'nothing' : `a ${type}`
  let message = `${name} must be ${expected}, received ${received}${shown}`
  if (type === 'missing') {
    message = `${name} is required and must be ${expected}`
  }
  if (expected === 'no extra fields') {
    message = `${name} is not a field on this input, received ${received}${shown}`
  }
  const details: Record<string, unknown> = { field: name, expected, receivedType: type }
  if (!secret && type !== 'missing') {
    details.received = typeof value === 'string' ? truncate(value) : value
  }
  return new PayvoraError(mode === 'input' ? 'INVALID_INPUT' : 'INVALID_OUTPUT', details, message)
}

function shownValue(value: unknown): string {
  if (typeof value === 'string') {
    return JSON.stringify(truncate(value))
  }
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
    return JSON.stringify(value)
  }
  return receivedType(value)
}

function truncate(value: string): string {
  return value.length > 80 ? `${value.slice(0, 77)}...` : value
}

function label(schema: Schema): string {
  if (schema.kind === 'string') {
    return 'a string'
  }
  if (schema.kind === 'boolean') {
    return 'a boolean'
  }
  if (schema.kind === 'integer') {
    return 'an integer'
  }
  if (schema.kind === 'number') {
    return 'a number'
  }
  if (schema.kind === 'enum') {
    return `one of ${schema.values.join(', ')}`
  }
  if (schema.kind === 'array') {
    return 'an array'
  }
  if (schema.kind === 'object' || schema.kind === 'record') {
    return 'an object'
  }
  if (schema.kind === 'function') {
    return 'a function'
  }
  if (schema.kind === 'nullable') {
    return `${label(schema.schema)} or null`
  }
  if (schema.kind === 'union') {
    return schema.options.map((option) => label(option)).join(' or ')
  }
  if (schema.kind === 'json') {
    return 'a JSON value'
  }
  return 'nothing'
}

function receivedType(value: unknown): string {
  if (value === null) {
    return 'null'
  }
  if (Array.isArray(value)) {
    return 'array'
  }
  if (typeof value === 'number' && !Number.isFinite(value)) {
    return 'number'
  }
  return typeof value
}

function optionMatches(option: Schema, value: unknown): boolean {
  if (option.kind === 'string' || option.kind === 'enum') {
    return typeof value === 'string'
  }
  if (option.kind === 'integer' || option.kind === 'number') {
    return typeof value === 'number'
  }
  if (option.kind === 'boolean') {
    return typeof value === 'boolean'
  }
  if (option.kind === 'array') {
    return Array.isArray(value)
  }
  if (option.kind === 'object' || option.kind === 'record') {
    return isPlainObject(value)
  }
  if (option.kind === 'nullable') {
    return value === null || optionMatches(option.schema, value)
  }
  if (option.kind === 'union') {
    return option.options.some((item) => optionMatches(item, value))
  }
  return true
}

function isInteger(value: unknown): boolean {
  return typeof value === 'number' && Number.isSafeInteger(value)
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function join(path: string, key: string): string {
  return path ? `${path}.${key}` : key
}

function rootName(mode: Mode): string {
  return mode === 'input' ? 'input' : 'result'
}

function secretPath(path: string): boolean {
  const name = path.split('.').at(-1) ?? ''
  return SECRET_NAMES.has(name)
}
