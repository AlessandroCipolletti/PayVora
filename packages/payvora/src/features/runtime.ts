import { PayvoraError } from '../errors.js'
import { CORE_FEATURE, FEATURE_IDS, FEATURES, type FeatureId } from './registry.js'

type FeatureRef = FeatureId | 'core'

interface FeatureHost {
  config: { features: readonly FeatureId[] }
}

const ROUTE_OWNERS: Array<{ method: string; path: string; owner: FeatureRef }> = []

function remember(owner: FeatureRef, routes: readonly string[]): void {
  for (const route of routes) {
    const space = route.indexOf(' ')
    ROUTE_OWNERS.push({ method: route.slice(0, space), path: route.slice(space + 1), owner })
  }
}

remember('core', CORE_FEATURE.routes)
for (const id of FEATURE_IDS) {
  remember(id, FEATURES[id].routes)
}

export function hasFeature(host: FeatureHost, feature: FeatureId): boolean {
  return host.config.features.includes(feature)
}

export function requireFeature(host: FeatureHost, feature: FeatureId): void {
  if (host.config.features.includes(feature)) {
    return
  }
  const line = [...host.config.features, feature].join(',')
  throw new PayvoraError(
    'FEATURE_NOT_ENABLED',
    { feature, features: [feature] },
    `Feature "${feature}" is not enabled. Set PAYVORA_FEATURES=${line} or add '${feature}' to features.`,
  )
}

export function featureApi<T extends Record<string, unknown>>(
  host: FeatureHost,
  feature: FeatureRef,
  api: T,
  overrides: Partial<Record<keyof T, FeatureRef>> = {},
): T {
  const wrapped = {} as T
  for (const key of Object.keys(api) as Array<keyof T>) {
    const value = api[key]
    const owner = overrides[key] ?? feature
    if (typeof value === 'function') {
      const fn = value as (...args: unknown[]) => unknown
      wrapped[key] = ((...args: unknown[]) => {
        if (owner !== 'core') {
          requireFeature(host, owner)
        }
        return fn(...args)
      }) as T[typeof key]
      continue
    }
    if (value && typeof value === 'object' && !Array.isArray(value)) {
      wrapped[key] = featureApi(host, owner, value as Record<string, unknown>) as T[typeof key]
      continue
    }
    wrapped[key] = value
  }
  return wrapped
}

function pathMatches(pattern: string, requestPath: string): boolean {
  const patternParts = pattern.split('/')
  const requestParts = requestPath.split('/')
  if (patternParts.length !== requestParts.length) {
    return false
  }
  for (let index = 0; index < patternParts.length; index += 1) {
    const part = patternParts[index] ?? ''
    if (part.startsWith('{') && part.endsWith('}')) {
      continue
    }
    if (part !== requestParts[index]) {
      return false
    }
  }
  return true
}

export function routeOwner(method: string, requestPath: string): FeatureRef | null {
  let found: { path: string; owner: FeatureRef } | null = null
  for (const route of ROUTE_OWNERS) {
    if (route.method !== method || !pathMatches(route.path, requestPath)) {
      continue
    }
    if (!found || route.path.length > found.path.length) {
      found = route
    }
  }
  return found?.owner ?? null
}

export function routeEnabled(features: readonly FeatureId[], method: string, path: string): boolean {
  const owner = routeOwner(method, path)
  if (!owner || owner === 'core') {
    return true
  }
  return features.includes(owner)
}

function eventMatches(pattern: string, type: string): boolean {
  if (pattern.endsWith('.*')) {
    return type.startsWith(pattern.slice(0, -1))
  }
  return pattern === type
}

export function webhookOwner(type: string): FeatureRef | null {
  if (CORE_FEATURE.webhookEvents.some((pattern) => eventMatches(pattern, type))) {
    return 'core'
  }
  for (const id of FEATURE_IDS) {
    if (FEATURES[id].webhookEvents.some((pattern) => eventMatches(pattern, type))) {
      return id
    }
  }
  return null
}
