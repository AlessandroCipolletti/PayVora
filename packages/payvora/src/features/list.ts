import { FEATURE_IDS, FEATURE_PRESETS, FEATURES, type FeatureId, type FeaturePresetName } from './registry.js'

export interface FeatureListEntry {
  id: FeatureId
  summary: string
  requires: { all: FeatureId[]; any: FeatureId[] }
  tables: string[]
  routes: string[]
  webhookEvents: string[]
  config: string[]
  env: string[]
}

export interface FeaturePresetEntry {
  id: FeaturePresetName
  features: FeatureId[]
}

export interface FeatureListReport {
  features: FeatureListEntry[]
  presets: FeaturePresetEntry[]
}

export function featureListReport(): FeatureListReport {
  const presetNames = Object.keys(FEATURE_PRESETS) as FeaturePresetName[]
  return {
    features: FEATURE_IDS.map((id) => {
      const feature = FEATURES[id]
      return {
        id,
        summary: feature.summary,
        requires: { all: [...feature.requires.all], any: [...feature.requires.any] },
        tables: [...feature.tables],
        routes: [...feature.routes],
        webhookEvents: [...feature.webhookEvents],
        config: [...feature.config],
        env: [...feature.env],
      }
    }),
    presets: presetNames.map((id) => ({ id, features: [...FEATURE_PRESETS[id]] })),
  }
}

export function formatFeatureList(report: FeatureListReport): string {
  const features = report.features.map((feature) => `${feature.id} — ${feature.summary}`).join('\n')
  const presets = report.presets.map((preset) => `${preset.id} — ${preset.features.join(', ')}`).join('\n')
  return `${features}\n\nPresets\n${presets}\n`
}
