import { PayvoraError } from '../errors.js'
import {
  FEATURE_PRESETS,
  FeatureSelectionError,
  requirePreset,
  resolveFeatureSelection,
  type FeatureId,
  type FeaturePresetName,
} from './registry.js'

const PRESET_NAMES = Object.keys(FEATURE_PRESETS) as FeaturePresetName[]

export interface FeatureSources {
  code?: string | readonly string[]
  env?: string | null
}

function codeIsSet(code: string | readonly string[] | undefined): code is string | readonly string[] {
  if (code === undefined) {
    return false
  }
  if (typeof code === 'string') {
    return code.trim().length > 0
  }
  return true
}

function envIsSet(env: string | null | undefined): env is string {
  return typeof env === 'string' && env.trim().length > 0
}

function sameIds(left: readonly FeatureId[], right: readonly FeatureId[]): boolean {
  if (left.length !== right.length) {
    return false
  }
  return left.every((id, index) => id === right[index])
}

function listed(ids: readonly FeatureId[]): string {
  return ids.length > 0 ? ids.join(', ') : 'none'
}

function asPayvoraError(error: unknown): never {
  if (error instanceof FeatureSelectionError) {
    throw new PayvoraError(error.code, {}, error.message)
  }
  throw error
}

export function resolveInitSelection(input: { features?: string; preset?: string }): string | null {
  const features = input.features?.trim() ?? ''
  const preset = input.preset?.trim() ?? ''
  if (!features && !preset) {
    return null
  }
  try {
    if (preset) {
      requirePreset(preset)
    }
    const fromFeatures = features ? resolveFeatureSelection(features) : null
    const fromPreset = preset ? resolveFeatureSelection(preset) : null
    if (fromFeatures && fromPreset && !sameIds(fromFeatures, fromPreset)) {
      const presetOnly = fromPreset.filter((id) => !fromFeatures.includes(id))
      const featureOnly = fromFeatures.filter((id) => !fromPreset.includes(id))
      throw new PayvoraError(
        'FEATURES_MISMATCH',
        { code: presetOnly, env: featureOnly },
        `Features from code and PAYVORA_FEATURES differ: code has ${listed(presetOnly)}; PAYVORA_FEATURES has ${listed(featureOnly)}.`,
      )
    }
    if (preset) {
      return preset
    }
    if (!fromFeatures) {
      return null
    }
    const parts = features.split(',').map((part) => part.trim()).filter((part) => part.length > 0)
    const only = parts[0]
    if (parts.length === 1 && only && Object.prototype.hasOwnProperty.call(FEATURE_PRESETS, only)) {
      return only
    }
    return fromFeatures.join(',')
  } catch (error) {
    asPayvoraError(error)
  }
}

export function resolveConfiguredFeatures(sources: FeatureSources): FeatureId[] {
  const code = sources.code
  const env = sources.env
  if (!codeIsSet(code) && !envIsSet(env)) {
    throw new PayvoraError(
      'FEATURES_NOT_CONFIGURED',
      {},
      `Set PAYVORA_FEATURES or pass features to createPayvora({ features }). Presets: ${PRESET_NAMES.join(', ')}.`,
    )
  }
  try {
    if (codeIsSet(code) && envIsSet(env)) {
      const fromCode = resolveFeatureSelection(code)
      const fromEnv = resolveFeatureSelection(env)
      if (!sameIds(fromCode, fromEnv)) {
        const codeOnly = fromCode.filter((id) => !fromEnv.includes(id))
        const envOnly = fromEnv.filter((id) => !fromCode.includes(id))
        throw new PayvoraError(
          'FEATURES_MISMATCH',
          { code: codeOnly, env: envOnly },
          `Features from code and PAYVORA_FEATURES differ: code has ${listed(codeOnly)}; PAYVORA_FEATURES has ${listed(envOnly)}.`,
        )
      }
      return fromCode
    }
    if (codeIsSet(code)) {
      return resolveFeatureSelection(code)
    }
    if (envIsSet(env)) {
      return resolveFeatureSelection(env)
    }
    throw new PayvoraError(
      'FEATURES_NOT_CONFIGURED',
      {},
      `Set PAYVORA_FEATURES or pass features to createPayvora({ features }). Presets: ${PRESET_NAMES.join(', ')}.`,
    )
  } catch (error) {
    asPayvoraError(error)
  }
}
