---
id: 3
type: story
title: "Runtime LexiconLoader, Zod manifest schema & shard cache"
parent: epic-sharded-lexicon-pipeline
covers: [E02-REQ-16, E02-REQ-17, E02-REQ-18, E02-REQ-19, E02-REQ-20, E02-REQ-21]
okrs: [OKR-1, OKR-2]
invariants: [INV-2, INV-7]
context:
  - _bmad-output/initiative-vocab-builder-v1/tickets/epic-sharded-lexicon-pipeline/epic-sharded-lexicon-pipeline.md
  - _bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md
  - _bmad-output/initiative-vocab-builder-v1/tickets/epic-app-shell-storage-ci/tickets/story-app-shell-routing-ci.md
  - _bmad-output/initiative-vocab-builder-v1/tickets/epic-app-shell-storage-ci/tickets/story-domain-types-storage-adapter.md
after: [2, "1.1", "1.2"]
refined: true
hitl: false
risk: medium
---

# Runtime LexiconLoader, Zod manifest schema & shard cache

## Description

Implements the browser-safe TypeScript lexicon loading layer (`src/lexicon/schema.ts` and `src/lexicon/loader.ts`) consumed by `E03` (placement), `E04` (study), and `E05` (profile). Depends on `E01` Story `1.1` (Vite/Vitest/Zod scaffold, `base: '/vocab-builder/'`), `E01` Story `1.2` (`src/domain/types.ts` `DomainTypes`), and `E02` Story `2` (manifest/shard/`placement-probes.json` contract).

**Key outcomes:**
- **Zod runtime contract:** Exports Zod schemas validating `LexiconManifest`, shard `Lexeme` arrays, and `placement-probes.json`, enforcing `INV-7` non-empty headword/POS/definition checks at runtime.
- **Fast lazy loading & caching:** Fetches only the manifest and requested tier shard relative to `/vocab-builder/`, caches parsed shards in memory, deduplicates concurrent in-flight requests, and caches `placement-probes.json` once per session (`OKR-1`, `OKR-2`).
- **Safe failure envelopes:** Returns typed `{ ok: true, value } | { ok: false, error }` results on network, HTTP, JSON, or schema failures without throwing unhandled rejections, touching `localStorage`, or caching invalid payloads.

## Requirements

- **E02-REQ-16 — Zod runtime schemas:** The `src/lexicon/schema.ts` module shall export Zod schemas validating `LexiconManifest`, shard `Lexeme` arrays, and `placement-probes.json` aligned with `src/domain/types.ts` (`DomainTypes`).
- **E02-REQ-17 (OKR-2) — Subpath lazy shard loading:** WHEN a caller requests the manifest or a single tier shard through `LexiconLoader`, the loader shall fetch static JSON relative to Vite's `/vocab-builder/` base path without downloading unrequested tier shards or calling any backend API (`INV-2`).
- **E02-REQ-18 (OKR-2) — In-memory shard caching and dedupe:** WHEN a caller requests a tier shard that is cached or currently in flight, `LexiconLoader` shall return the cached data or share the active promise without issuing a duplicate fetch.
- **E02-REQ-19 (OKR-1) — Placement probes loading:** WHEN `E03` or another caller invokes `loadPlacementProbes()` on `LexiconLoader`, the loader shall fetch, Zod-validate, and cache `placement-probes.json` once per session.
- **E02-REQ-20 — Typed fetch and HTTP error envelope:** IF fetching `manifest.json`, a tier shard, or `placement-probes.json` fails with a network error or non-OK HTTP status, THEN `LexiconLoader` shall return a typed `{ ok: false, error }` result instead of throwing an unhandled rejection or touching `localStorage`.
- **E02-REQ-21 — Schema rejection and cache hygiene:** IF a fetched manifest, shard, or probe file fails JSON parsing or Zod validation (including `INV-7` field requirements), THEN `LexiconLoader` shall return `{ ok: false, error }` without caching the invalid payload.

## Invariants & Boundaries

- Binding invariants: `INV-2` (static files under `/vocab-builder/`, zero backend/secrets), `INV-7` (reject entries missing headword, POS, or non-empty definition).
- Must not change: `src/domain/types.ts`, `src/storage/`, hash routing, `useKeyBindings`, or CI workflows from `E01`; Python ETL/shard artifacts from Stories 1–2.
- Out of scope: Placement quiz UI/estimator (`E03`), study burst UI/FSRS (`E04`), profile aggregations (`E05`), and offline PWA service-worker caching (deferred post-v1).

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E02-REQ-16 | Validate sample manifest, shard, and probe payloads via `src/lexicon/schema.ts` | Valid payloads pass and type-align with `DomainTypes`; entries missing headword/POS/definition fail validation | Vitest + `tsc --noEmit` |
| E02-REQ-17 | Request manifest and `tier-01` via `LexiconLoader` with mocked `fetch` | Requests `/vocab-builder/lexicon/manifest.json` and `/vocab-builder/lexicon/shards/tier-01.json` only; zero other shard fetches | Vitest (`vi.fn()` `fetch` mock) |
| E02-REQ-18 | Issue two concurrent `loadShard('tier-01')` calls, then one sequential call | Underlying `fetch` called exactly once; all three callers receive identical parsed shard data | Vitest |
| E02-REQ-19 | Call `loadPlacementProbes()` twice | Fetches `/vocab-builder/lexicon/placement-probes.json` once, Zod-validates, and returns cached probes | Vitest |
| E02-REQ-20 | Mock network rejection and HTTP `404`/`500` responses | Returns `{ ok: false, error }` cleanly; zero unhandled rejections; zero `localStorage` calls | Negative Vitest test |
| E02-REQ-21 | Mock malformed JSON, missing `lexiconVersion`, and `Lexeme` missing definition; retry with valid payload | First call returns `{ ok: false, error }` and does not cache bad result; retry fetches fresh and succeeds | Negative Vitest test |

Verify: Run `npm run typecheck && npm test` (Node 24, Vitest) and confirm all `src/lexicon/` schema, lazy-load, caching/dedupe, placement-probe, and negative error/hygiene tests pass alongside `E01` tests, plus verify `src/lexicon/` imports zero React or Dexie modules.

## References

- parent — `_bmad-output/initiative-vocab-builder-v1/tickets/epic-sharded-lexicon-pipeline/epic-sharded-lexicon-pipeline.md`, section Requirements
- architecture — `_bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md`, sections `AD-1`, `AD-3`, `AD-7`, Consistency conventions, Contract index
- dependency — `_bmad-output/initiative-vocab-builder-v1/tickets/epic-app-shell-storage-ci/tickets/story-app-shell-routing-ci.md`, section Requirements (`E01-REQ-01` Vite `base: '/vocab-builder/'`)
- dependency — `_bmad-output/initiative-vocab-builder-v1/tickets/epic-app-shell-storage-ci/tickets/story-domain-types-storage-adapter.md`, section Requirements (`E01-REQ-10` `DomainTypes`)

## Notes

- Cross-epic dependency: Do not start Story 3 until `E01` Story `1.1` (Vite/Vitest/Zod scaffold, `base: '/vocab-builder/'`) and `E01` Story `1.2` (`src/domain/types.ts` `DomainTypes`) are merged; Stories 1 and 2 have no dependency on `E01`.
- Note: Use `import.meta.env.BASE_URL` (falling back safely to a constructor-injected `baseUrl` option for Node/Vitest tests) so URL joining never double-slashes or breaks under `/vocab-builder/`.
- Note: Keep `src/lexicon/` free of `react` and `dexie` imports per Architecture Spine module boundaries.
