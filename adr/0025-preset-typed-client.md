# 0025. Preset-typed client

Checked on 18 December 2026.

## Decision

`createPayvora({ features })` returns a client whose methods are core plus the features named by a literal. The literal may be a preset (`'saas'`), a comma list (`'saas,trials'`), or an array (`['saas', 'trials']`). A missing requirement is a type error. A plain `string`, including `process.env.PAYVORA_FEATURES` alone, stays the full `Payvora` client. `createBuyer({ features })` narrows the same way. Omitting `features` on the buyer stays the full buyer.

The import stays `payvora/server`. Disabled methods still throw `FEATURE_NOT_ENABLED`. Adding a feature later widens the literal and runs `payvora features enable`.

This amends the “no compile-time narrowing” sentence in [0022](0022-runtime-feature-selection.md).

## Consequences

Method owners live in one map. The runtime gate, the client type, and the method table read it. Agent navigation for a preset is `docs/agents/presets/<name>.md`.
