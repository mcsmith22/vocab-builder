---
title: "Runtime LexiconLoader, Zod manifest schema & shard cache"
ticket: story-lexicon-loader-schema-cache
status: built
interactive: false
review: "low"
baseline_revision: "208e4789e11d7e7381fae1a93cda5d0495d069f2"
---

# Story 2.3 Result — Runtime LexiconLoader, Zod manifest schema & shard cache

## Summary

Implemented `src/lexicon/schema.ts`, `src/lexicon/loader.ts`, and `src/lexicon/index.ts` with Vitest coverage in `src/lexicon/schema.test.ts` and `src/lexicon/loader.test.ts`. Zero files outside `src/lexicon/` (plus this result file) were modified.

## Schema Parity (`scripts/lexicon/shard.py` ↔ `src/domain/types.ts`)

Because Story 2.3 may not alter `scripts/lexicon/` or `src/domain/types.ts`, `src/lexicon/schema.ts` validates the exact wire JSON emitted by `scripts/lexicon/shard.py` and maps it into canonical `DomainTypes` with compile-time verification:

- `manifest.json`: `schemaVersion` (`"1.0.0"` → major integer `1`), `lexiconVersion`, `basePath`, `shardSize`, `tierCount`, `totalLemmas`, `placementProbesPath` → `probesPath`, `attributionPath`, `wordnetEnabled`, `coverage`, and `shards[]` (mapped to both `tiers: Tier[]` and `shards: LexiconShardRef[]`).
- `shards/tier-NN.json`: `lexemeId` → `id`, `lemma`, `normalizedLemma`, `pos` (`intj` → `interj`, `part` → `other`; all other 9 tags identical), `rank` → `frequencyRank`, `zipf`, `tier` → `tierId` (`tier-NN`), `definition` → `definitions: [definition]`, `examples[0]` → optional `example`, `domains`, `registers`, `roots`, `tags`, `ipa`, plus `lexiconVersion` from cached manifest (or constructor fallback `''`).
- `placement-probes.json`: `PlacementProbesSchema` validates `schemaVersion`, `lexiconVersion`, `totalProbes`, `probesPerTier`, and `probes[]` (`lexemeId`, `lemma`, `pos`, `tier`, `rank`, `zipf`, `definition`, `shardUrl`) with exact count and uniqueness checks.

## Rulings

- Ruling: Default `generatedAt` to `''` in `toDomainManifest()` when the wire manifest omits `generatedAt` — `scripts/lexicon/shard.py` does not emit a build timestamp, and fabricating `new Date().toISOString()` on parse would break deterministic caching — cost if wrong: downstream UI displaying `generatedAt` sees `''` until `shard.py` emits a timestamp.
- Ruling: Map `scripts/lexicon/models.py` POS tags `intj` → `interj` and `part` → `other` in `toDomainPartOfSpeech()` — aligns Python ETL output with `src/domain/types.ts` `PartOfSpeech` without modifying either owner — cost if wrong: particles lose granularity if UI later distinguishes `part` from `other`.
- Ruling: Do not run `tickets.py mark 2.3` inside this subagent — isolation forbids editing `tickets.toml` alongside concurrent subagents — parent orchestrator should mark ticket `2.3` `built`.
- Ruling: Read `baseline_revision` directly from `.git/refs/heads/feat/e01-story-1-1-app-shell` — `git` command in sandbox failed with `xcode-select` permission error (`Operation not permitted` on `/var/db/xcode_select_link`).

## Verification & AC Proof

| ID | Implementation (file:line) | Executed Test / Command | Observed Result |
| --- | --- | --- | --- |
| E02-REQ-16 | `src/lexicon/schema.ts:1` (wire schemas, `DomainTypes` schemas, adapters) | `npx vitest run src/lexicon/` (`schema.test.ts`, 6 tests) + `npm run typecheck` | Pass — valid shapes match `shard.py` & `DomainTypes`; invalid POS/INV-7/count/path rejected |
| E02-REQ-17 | `src/lexicon/loader.ts:138`, `src/lexicon/loader.ts:166` | `npx vitest run src/lexicon/` (`loader.test.ts` subpath lazy-load test) | Pass — fetches only `/vocab-builder/lexicon/manifest.json` and `/vocab-builder/lexicon/shards/tier-01.json` |
| E02-REQ-18 | `src/lexicon/loader.ts:174` (`shardCache`, `shardsInFlight`) | `npx vitest run src/lexicon/` (`loader.test.ts` concurrent dedupe & cache test) | Pass — 2 concurrent + 1 sequential call issue 1 `fetch`; identical object reference returned |
| E02-REQ-19 | `src/lexicon/loader.ts:224` (`loadPlacementProbes`) | `npx vitest run src/lexicon/` (`loader.test.ts` probes cache test) | Pass — 2 concurrent + 1 sequential call fetch `/vocab-builder/lexicon/placement-probes.json` once |
| E02-REQ-20 | `src/lexicon/loader.ts:278` (`fetchAndValidate` error mapping) | `npx vitest run src/lexicon/` (`loader.test.ts` network/404/500 + throwing `localStorage` test) | Pass — returns `{ ok: false, error }` (`NETWORK_ERROR`, `HTTP_ERROR`); 0 `localStorage` accesses |
| E02-REQ-21 | `src/lexicon/loader.ts:154`, `src/lexicon/loader.ts:207`, `src/lexicon/loader.ts:242` | `npx vitest run src/lexicon/` (`loader.test.ts` malformed JSON, missing `lexiconVersion`, blank `definition`, bad probes retry) | Pass — returns `{ ok: false, error }` (`PARSE_ERROR` / `SCHEMA_ERROR`), never caches bad payloads, retries succeed |
| INV-2 | `src/lexicon/loader.ts:81` (`resolveDefaultLexiconBaseUrl`) | `npx vitest run src/lexicon/` (`loader.test.ts` subpath & boundary AST tests) | Pass — static relative URLs under `/vocab-builder/lexicon/`; zero backend/React/Dexie imports |
| INV-7 | `src/lexicon/schema.ts:238`, `src/lexicon/schema.ts:276`, `src/lexicon/schema.ts:368` | `npx vitest run src/lexicon/` (`schema.test.ts` + `loader.test.ts`) | Pass — rejects blank/missing `lemma`, `pos`, `definition`, or `lexemeId` |
| OKR-1 | `src/lexicon/loader.ts:224` | `npx vitest run src/lexicon/` | Pass — probes fetched & validated once per session (end-to-end timing `NOT VERIFIED` until `E03` UI exists) |
| OKR-2 | `src/lexicon/loader.ts:166` | `npx vitest run src/lexicon/` | Pass — lazy per-tier fetch + dedupe/cache (browser cold-load timing `NOT VERIFIED` until published shards + UI exist) |

Command output summary:
- `npx vitest run src/lexicon/`: **2 test files passed (2), 16 tests passed (16)** (`loader.test.ts` 10 tests, `schema.test.ts` 6 tests).
- `npm run lint`: **exit 0** (no errors or warnings).
- `npm run typecheck`: **exit 0** (`tsc --noEmit && tsc -p tsconfig.node.json --noEmit`).

## Review

Executed level: `low` (inline pass over `src/lexicon/*` against `scripts/lexicon/shard.py` fixture output and `src/domain/types.ts`).
Findings fixed in pass:
1. Removed ambiguous `isLexiconResult` runtime check in `loader.ts` by making `fetchAndValidate`'s `transform` return `LexiconResult<TOut>` explicitly.
2. Cleared `manifestInFlight`, `probesInFlight`, and `shardsInFlight` inside `clearCache()` so an immediate post-clear call fetches fresh instead of joining a pre-clear promise; added regression test in `loader.test.ts`.
3. Added explicit retry/cache-hygiene test for invalid `placement-probes.json` in `loader.test.ts`.

Verified real output emitted by `scripts/lexicon/etl.py` + `scripts/lexicon/shard.py` (using `scripts/lexicon/tests/fixtures/sample_kaikki.jsonl` into `/tmp/vb-lex-check`, removed after check) field-for-field against `src/lexicon/schema.ts`.

## Follow-ups

- Wire `tickets.py mark 2.3 built` (skipped here to respect `tickets.toml` isolation).
- Note for `E02`/`E03`/`E04`/`E05` integration: `scripts/lexicon/shard.py` and `src/domain/types.ts` still differ on raw field names (`lexemeId` vs `id`, `definition` vs `definitions[]`, `rank` vs `frequencyRank`, `intj`/`part` vs `interj`/`other`, `generatedAt` missing). `src/lexicon/schema.ts` bridges both cleanly today.
- Full `npm test` (including `src/storage/`, `src/shared/`, `src/test/`) and live browser check against published `public/lexicon/shards/` were **NOT VERIFIED** in this isolated subagent run (concurrent subagents active; full `public/lexicon/` shards not yet generated).
