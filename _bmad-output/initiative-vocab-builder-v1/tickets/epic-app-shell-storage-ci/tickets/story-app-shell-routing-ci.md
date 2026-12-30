---
id: 1
type: story
title: "App shell, hash routing, keyboard hook & Node 24 CI"
parent: epic-app-shell-storage-ci
covers: [E01-REQ-01, E01-REQ-02, E01-REQ-03, E01-REQ-04, E01-REQ-05, E01-REQ-06, E01-REQ-07, E01-REQ-08, E01-REQ-09]
okrs: [OKR-2]
invariants: [INV-2, INV-5]
context:
  - _bmad-output/initiative-vocab-builder-v1/tickets/epic-app-shell-storage-ci/epic-app-shell-storage-ci.md
  - _bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md
  - AGENTS.md
  - .github/workflows/deploy.yml
after: []
refined: true
hitl: false
risk: medium
---

# App shell, hash routing, keyboard hook & Node 24 CI

## Description

Scaffolds the static Vite + React + TypeScript application configured for GitHub Pages subpath hosting (`base: '/vocab-builder/'`) with hash routing, a centralized `useKeyBindings` hook, a local cold-ready timing mark, and Node 24 automation gates.

**Key outcomes:**
- **Shell & routing:** Serves `#/`, `#/place`, `#/study`, `#/profile`, and `#/bank` with placeholder views and a fallback to `#/` for unknown hashes (`AD-1`).
- **Keyboard infrastructure:** Provides a reusable `useKeyBindings` hook under `src/shared/` that ignores shortcuts inside text-entry controls unless opted in (`AD-8`).
- **Runtime & CI pin:** Pins Node 24 (`.nvmrc` / `package.json` `engines`), creates `.github/workflows/ci.yml`, and bumps `.github/workflows/deploy.yml` from Node 22 to Node 24 (`ts-fsrs` v6 readiness). Refresh `AGENTS.md` verification notes once scaffolded.

## Requirements

- **E01-REQ-01 — Subpath static build:** WHEN the repository builds the application with Vite, the build pipeline shall output static assets configured with `base: '/vocab-builder/'` and zero runtime backend calls or embedded secrets.
- **E01-REQ-02 — Hash routing shell:** WHEN a learner opens or navigates to `#/`, `#/place`, `#/study`, `#/profile`, or `#/bank`, the app shell shall render the matching route view without issuing server-side path rewrites.
- **E01-REQ-03 — Unknown route fallback:** IF a learner navigates to an unrecognized hash route, THEN the app shell shall display a fallback navigation view returning to `#/`.
- **E01-REQ-04 — Centralized keyboard bindings:** WHEN a learner presses a registered shortcut key outside a text-input element, the `useKeyBindings` hook shall invoke the bound action handler for the active route or screen.
- **E01-REQ-05 — Text-input shortcut guard:** IF focus resides inside an `<input>`, `<textarea>`, or `[contenteditable]` element, THEN the `useKeyBindings` hook shall ignore non-explicit shortcut keys unless the binding opts in (such as `Enter` or `Escape`).
- **E01-REQ-06 (OKR-2) — Cold-load timing mark:** WHEN the app shell completes initial interactive mount, the shell shall record a local `performance.now()` cold-ready mark accessible to diagnostics without transmitting external analytics.
- **E01-REQ-07 — PR CI workflow on Node 24:** WHEN a pull request targets `develop` or `main`, `.github/workflows/ci.yml` shall run `npm ci`, lint, TypeScript typecheck, Vitest unit tests, and Vite production build on Node 24.
- **E01-REQ-08 — Pages deploy workflow Node 24 bump:** WHEN commits merge to `main` with a `package.json` present, `.github/workflows/deploy.yml` shall build `dist/` on Node 24 and deploy it to GitHub Pages.
- **E01-REQ-09 — CI failure gate:** IF lint, typecheck, tests, or build fails in `.github/workflows/ci.yml`, THEN the workflow shall exit non-zero and block merge readiness.

## Invariants & Boundaries

- Binding invariants: `INV-2` (static Pages compatibility under `/vocab-builder/`, zero backend/secrets), `INV-5` (full keyboard operability foundation).
- Must not change: Existing GitHub Pages deploy permissions, `main` branch trigger, or `concurrency` block in `.github/workflows/deploy.yml` beyond bumping `node-version` to `"24"`.
- Out of scope: IndexedDB `StorageAdapter` (Story 2), `BackupBundle` export/import (Story 3), lexicon pipeline (`E02`), and visual design tokens (deferred to Sally `ux-system`).

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| E01-REQ-01 | `npm run build` | `dist/index.html` references assets prefixed with `/vocab-builder/` and zero external API endpoints or secrets | Build output inspection + smoke test |
| E01-REQ-02 | Navigate `#/`, `#/place`, `#/study`, `#/profile`, `#/bank` | Matching route heading renders with zero HTTP 404 requests | React Testing Library route test |
| E01-REQ-03 | Navigate `#/does-not-exist` | Fallback view renders with working link/action back to `#/` | React Testing Library negative test |
| E01-REQ-04 | Press bound shortcut outside text input | Bound handler invoked once | Vitest + RTL hook test |
| E01-REQ-05 | Focus `<input>`, `<textarea>`, or `[contenteditable]` and press shortcut | Non-opted-in shortcut ignored; opted-in `Enter`/`Escape` fires | Vitest + RTL hook test |
| E01-REQ-06 | Mount root shell component | Local `performance.now()` cold-ready mark exists and `fetch` is not called | Unit/RTL test |
| E01-REQ-07, E01-REQ-08, E01-REQ-09 | Inspect workflows + run CI script locally | `.github/workflows/ci.yml` targets PRs to `develop`/`main` on Node 24 running `npm ci`, lint, typecheck, test, build; `deploy.yml` uses `node-version: "24"`; failing step exits non-zero | YAML inspection + local `npm ci && npm run lint && npm run typecheck && npm test && npm run build` |

Verify: Run `npm run lint && npm run typecheck && npm test && npm run build` on Node 24, serve `dist/` under `/vocab-builder/`, and switch through all five hash routes using keyboard navigation only with zero console errors or 404 requests.

## References

- parent — `_bmad-output/initiative-vocab-builder-v1/tickets/epic-app-shell-storage-ci/epic-app-shell-storage-ci.md`, section Requirements
- architecture — `_bmad-output/initiative-vocab-builder-v1/arch-spine-vocab-builder-v1/arch-spine-vocab-builder-v1.md`, sections `AD-1`, `AD-8`, Stack (Node 24), Structural seed and operations
- context — `AGENTS.md`, Policy and Running and verifying
- workflow — `.github/workflows/deploy.yml`

## Notes

- Assumption: No `ux-system` exists yet; keep route shell minimal, semantic, and keyboard-focusable (`<nav>`, `<main>`, visible focus ring) so Sally can layer styling later without rewiring routing or hooks.
- Note: Include TypeScript `strict: true` and `noUncheckedIndexedAccess: true` per architecture spine Consistency conventions, and refresh `AGENTS.md` commands/Node version note once `package.json` and `.github/workflows/ci.yml` land.
- Note: Lock exact versions for Vite, React 19, TypeScript 5, Zod, Vitest, and `fake-indexeddb` in `package-lock.json` (do not install `ts-fsrs` yet unless needed; it lands in `E04`).
