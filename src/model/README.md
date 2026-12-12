# model/

The swing data model from the project spec (CHAIN_MODEL.md §1, kept outside the repo). Plain types plus pure functions, with no storage or UI code.

| File                         | What it does                                                                        |
| ---------------------------- | ----------------------------------------------------------------------------------- |
| [`types.ts`](types.ts)       | `Player`, `SwingRecord` (all six chain layers), `MechanicsResult`, phases, quality. |
| [`defaults.ts`](defaults.ts) | Constructors with empty context and every metric `unavailable`; `newId()`.          |
| [`validate.ts`](validate.ts) | Runtime validation with readable messages. Used on every save and every read.       |
| [`migrate.ts`](migrate.ts)   | Upgrades stored objects to the current `SCHEMA_VERSION`, one step at a time.        |

## Conventions

- **Times in a record are real time,** in milliseconds from clip start. `video.timeScale` converts video time to real time; it is less than 1 for slo-mo files that have the slow-down baked in.
- **Every metric is a `{ value, confidence, note? }` record.** `confidence` is `ok`, `low` (shown but visibly marked) or `unavailable`.
- **Context is optional.** Missing pitch, timing, bat and contact data is normal, and never blocks analysis.
- **Additions to CHAIN_MODEL.md §1.1:**
  - a `Player` entity
  - `video.fileFps` and `video.timeScale`
  - `analysis` provenance (app and metrics version, model, sample rate, filter settings, vertical-axis method, athlete selection)
  - `phases` with an auto/user source and `needsReview`
  - `quality`
  - per-metric confidence
  - absolute separation alongside change-from-stance

## Changing the schema

Bump `SCHEMA_VERSION`, add a step to `MIGRATIONS` in `migrate.ts` that upgrades the previous version, and add a test that migrates an old record. Bump `METRICS_VERSION` in `defaults.ts` whenever a metric formula changes, so stored results can be told apart.
