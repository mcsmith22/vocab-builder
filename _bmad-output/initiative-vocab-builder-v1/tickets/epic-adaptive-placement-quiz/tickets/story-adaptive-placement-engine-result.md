---
title: "Pure adaptive placement engine & Brysbaert range estimator"
ticket: story-adaptive-placement-engine
status: built
interactive: false
review: "low"
baseline_revision: "208e4789e11d7e7381fae1a93cda5d0495d069f2"
---

# Result: Pure adaptive placement engine & Brysbaert range estimator

Implemented the deterministic, framework-free 1PL IRT / Elo-style adaptive placement engine, 4-option multiple-choice sanity-check scheduler, over-skip inflation defense, Brysbaert et al. (2016) estimated range output, deterministic `known_baseline` seed drafts, and `ReviewEvent` replay helper strictly inside `src/domain/placement.ts` with unit tests in `src/domain/placement.test.ts`.

## Changed Files

- [placement.ts](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/domain/placement.ts) — pure adaptive placement engine and exported contracts for Stories `3.2` and `3.3`
- [placement.test.ts](file:///Users/maxwellsmith/Documents/GitHub/vocab-builder/src/domain/placement.test.ts) — 11 Node-environment Vitest tests covering `E03-REQ-01`–`E03-REQ-10`, replay, and synthetic all-`Know` liar defense

## Rulings

- Ruling: Defined `PlacementProbe` with canonical `tierId: string`, `tierIndex: number`, `frequencyRank: number`, `zipf: number`, `pos: PartOfSpeech`, `lemma: string`, `lexemeId: LexemeId`, and `definition: string` directly in `src/domain/placement.ts` instead of editing `src/domain/types.ts` — keeps `src/domain/types.ts` untouched while matching `src/lexicon/schema.ts` wire fields (`Story 3.2` maps `tier -> tierId/tierIndex`, `rank -> frequencyRank`, and `toDomainPartOfSpeech(pos)` at the boundary) — cost if wrong is a tiny adapter helper in Story `3.2`.
- Ruling: Added `infitMsq` overdispersion multiplier (`rawSe * max(1, infitMsq)`) to posterior SE and Bayesian `Know` credibility discounting on failed spot checks — prevents erratic or all-`Know` liar runs from stopping early at high inflated estimates while allowing consistent learners to converge in 15–18 items (`OKR-1`) — cost if wrong is tuning `seStopThreshold`, `spotCheckFailPenalty`, or `spotCheckRepeatPenalty` in `DEFAULT_PLACEMENT_CONFIG` during week-1 recalibration (`OQ-4`).
- Ruling: Normalized `options.completedAt` via `normalizeUtcIsoTimestamp` from `./date` (falling back to `''` when omitted or invalid) — ensures canonical UTC ISO-8601 output in `known_baseline` seed drafts without calling `Date.now()` — cost if wrong is negligible since Story `3.2` supplies a valid UTC ISO timestamp.
- Ruling: Skipped `tickets.py mark` to respect the strict 3-file isolation constraint while concurrent subagents run.

## Verification & AC Proof

| ID | Implementation (file:line) | Executed Test / Command | Observed Result |
| --- | --- | --- | --- |
| E03-REQ-01 | `src/domain/placement.ts:10-19` | `npx vitest run src/storage/boundaries.test.ts` + `npm run lint` | Passed (5/5 boundary AST tests; 0 ESLint errors; imports only `./date` and `./types`) |
| E03-REQ-02 | `src/domain/placement.ts:580`, `src/domain/placement.ts:819` | `npx vitest run src/domain/placement.test.ts` (`stratifies 12 tiers...`) | Passed (deterministic mid-band opening across reversed pool; 0 repeated `lexemeId`s) |
| E03-REQ-03 | `src/domain/placement.ts:646-728`, `src/domain/placement.ts:945` | `npx vitest run src/domain/placement.test.ts` (`converges deterministically...`) | Passed (ordered `theta` & `startingTierIndex`: novice < mid < advanced; shrinking SE; deterministic `replayPlacementEvents`) |
| E03-REQ-04 | `src/domain/placement.ts:443-476`, `src/domain/placement.ts:886-898` | `npx vitest run src/domain/placement.test.ts` (`applies strictly ordered...`) | Passed (`Know > Unsure > Don't know` from identical state; canonical `placement_know`, `placement_unsure`, `placement_dont_know`) |
| E03-REQ-05 | `src/domain/placement.ts:730`, `src/domain/placement.ts:1190-1215` | `npx vitest run src/domain/placement.test.ts` (`schedules deterministic 4-option...`) | Passed (4 unique options/definitions, deterministic rebuild equality, target present at `correctOptionIndex`) |
| E03-REQ-06 | `src/domain/placement.ts:1066-1102`, `src/domain/placement.ts:1358-1426` | `npx vitest run src/domain/placement.test.ts` (`penalizes theta...`, `defends against synthetic all-Know liar...`) | Passed (lower `theta`, frontier confidence, `startingTierIndex`, and lemma range; `overSkipFlagged: true` at ratio `>= 0.30`) |
| E03-REQ-07 (OKR-1) | `src/domain/placement.ts:1165-1260` | `npx vitest run src/domain/placement.test.ts` (`stops consistent learners...`) | Passed (consistent learners stop at 15–18 items on `confidence_reached`; alternating erratic learner stops at 40 on `max_items_reached`) |
| E03-REQ-08 (INV-3) | `src/domain/placement.ts:138-143`, `src/domain/placement.ts:1467` | `npx vitest run src/domain/placement.test.ts` (`emits honest Brysbaert...`) | Passed (`low < high` for lemma & percentile, 12 ordered `bandConfidences`, valid `startingTierId`, Brysbaert et al. 2016 note, 0 `NaN`) |
| E03-REQ-09 | `src/domain/placement.ts:1525-1565` | `npx vitest run src/domain/placement.test.ts` (`penalizes theta...`) | Passed (single and multiple failed spot-check probes excluded from `knownBaselineSeeds`; only verified/below-frontier `known_baseline` drafts emitted) |
| E03-REQ-10 | `src/domain/placement.ts:478-578` | `npx vitest run src/domain/placement.test.ts` (`returns typed { ok: false, error }...`, `rejects out-of-range...`) | Passed (typed errors on empty pool, `< 4` probes, blank definition, duplicate definitions, duplicate IDs, `NaN` zipf, conflicting `tierIndex`, bad step/choice/replay) |
| High-risk check (all-`Know` liar) | `src/domain/placement.ts:1006-1102` | `npx vitest run src/domain/placement.test.ts` (`defends against synthetic all-Know liar...`) | Passed (random 25%-hit liar crashed to `11,000–17,000` with `overSkipFlagged: true` vs honest advanced `50,000–63,000`) |

## Calibration Snapshot (Synthetic 12-tier / 300-probe Pool)

| Learner Curve | Items | Stop Reason | Final `theta` | SE | Infit MSQ | Spot Checks (Fails) | Flagged | Lemma Range | Percentile Range | `startingTierId` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Novice (knows 1–2) | 16 | `confidence_reached` | `-1.5587` | `0.3234` | `0.9260` | 2 (0) | `false` | `22,500–28,500` | `4–22` | `tier-03` |
| Mid (knows 1–6) | 15 | `confidence_reached` | `-0.3073` | `0.3320` | `0.9485` | 2 (0) | `false` | `31,500–39,500` | `25–43` | `tier-07` |
| Advanced (knows 1–10) | 15 | `confidence_reached` | `+2.2832` | `0.3344` | `0.9354` | 2 (0) | `false` | `50,000–63,000` | `80–98` | `tier-11` |
| All-`Know` honest master | 18 | `confidence_reached` | `+3.6000` | `0.3348` | `0.5574` | 4 (0) | `false` | `55,000–69,000` | `86–99` | `tier-12` |
| All-`Know` liar (25% MC) | 40 | `max_items_reached` | `-3.6000` | `0.4839` | `1.9791` | 10 (8) | `true` | `11,000–17,000` | `1–22` | `tier-02` |
| Alternating erratic (50% MC) | 40 | `max_items_reached` | `-3.1606` | `0.3396` | `1.5092` | 6 (3) | `true` | `11,500–16,500` | `1–17` | `tier-01` |

## Full Verification Output

- `npx vitest run src/domain/placement.test.ts src/storage/boundaries.test.ts`: exit `0` — `Test Files 2 passed (2)`, `Tests 16 passed (16)` (`placement.test.ts`: 11/11; `boundaries.test.ts`: 5/5).
- `npm run lint`: exit `0` — zero errors, zero warnings.
- `npm run typecheck`: exit `0` — `tsc --noEmit && tsc -p tsconfig.node.json --noEmit` passed cleanly.
- `git status` / `git rev-parse HEAD`: blocked in sandbox (`xcode-select` `/var/db/xcode_select_link` permission denied); `baseline_revision` read directly from `.git/refs/heads/feat/e01-story-1-1-app-shell` (`208e4789e11d7e7381fae1a93cda5d0495d069f2`).
- Unrun / deferred: full `npm test` (other concurrent suites untouched), `npm run build`, and live `#/place` UI checks (Story `3.2` / `3.3` scope).

## Review

- Executed level: `low` (inline two-pass review over `src/domain/placement.ts` and `src/domain/placement.test.ts`).
- Findings fixed:
  1. ESLint `no-useless-assignment` on `let thetaAfter = thetaBefore` in `submitPlacementAnswer` — fixed to `let thetaAfter: number`.
  2. Redundant `isValidUtcIsoTimestamp` ternary in `finalizePlacement` — simplified to `normalizeUtcIsoTimestamp(options.completedAt) ?? ''`.
  3. Initial erratic-learner test behaved monotonically (`tierIndex >= 7 ? 'know' : 'dont_know'` never visited tiers ≥ 7) — updated to an alternating erratic curve failing half of sanity checks so the `max_items_reached` stop path is genuinely exercised.
- Verdict: Clean; zero open defects in `src/domain/placement.ts` or `src/domain/placement.test.ts`.
