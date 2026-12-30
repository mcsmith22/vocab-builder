---
title: "App shell, hash routing, keyboard hook & Node 24 CI"
ticket: 1
status: built
interactive: false
review: medium
baseline_revision: "208e4789e11d7e7381fae1a93cda5d0495d069f2"
---

# Story 1.1 Result — App shell, hash routing, keyboard hook & Node 24 CI

## Verification & AC Proof

| ID | Implementation (`file:line`) | Executed Test / Command | Observed Result |
| --- | --- | --- | --- |
| E01-REQ-01 | `vite.config.ts:4-7` (`base: '/vocab-builder/'`), `index.html:1-12` | `npm run build` + `dist/index.html` inspection + `src/` grep | `dist/index.html` references `/vocab-builder/assets/index-DxmFZ3lC.js` and `/vocab-builder/assets/index-DyAaRXuz.css`; zero external URLs, `localStorage`, or secrets in `src/`. Live HTTP serving via `vite preview` is `NOT VERIFIED` (sandbox blocks loopback TCP `EPERM 127.0.0.1`). |
| E01-REQ-02 | `src/shared/routes.ts:11-71`, `src/shared/useHashRoute.ts:4-30`, `src/App.tsx:76-123` | `src/shared/routes.test.ts` (16 tests) + `src/test/App.test.tsx` (`renders matching views for all five canonical hash routes`) | Passed (28/28 total). All five routes (`#/`, `#/place`, `#/study`, `#/profile`, `#/bank`) render matching `<h1>` and `aria-current="page"`. |
| E01-REQ-03 | `src/shared/routes.ts:48-71`, `src/App.tsx:55-74` | `src/shared/routes.test.ts` (`#//`, `#//study`, `#/does-not-exist`, `#place`, `#/study/extra`, `#/study?mode=review`, `#/unknown/`) + `src/test/App.test.tsx` (`renders a fallback view...`) | Passed. Unknown hashes render `Page not found` with working `#/` link and `Go Home` button. |
| E01-REQ-04 | `src/shared/useKeyBindings.ts:38-78`, `src/shared/AppShell.tsx:48-57` | `src/test/useKeyBindings.test.tsx` (6 tests) + `src/test/App.test.tsx` (`navigates between routes using shell keyboard shortcuts...`) | Passed. Registered shortcuts fire once outside editable controls; case-insensitive single letters; modifiers, `isComposing`, and disabled bindings ignored. |
| E01-REQ-05 | `src/shared/useKeyBindings.ts:13-29`, `src/shared/useKeyBindings.ts:59-64` | `src/test/useKeyBindings.test.tsx` + `src/test/App.test.tsx` (`ignores shell navigation shortcuts when focus is inside a text input`) | Passed. `<input>`, `<textarea>`, `<select>`, and editable `[contenteditable]` (including nested children) ignore non-opted-in bindings; `contenteditable="false"` and opted-in `Enter`/`Escape` fire. |
| E01-REQ-06 / OKR-2 | `src/shared/diagnostics.ts:1-49`, `src/shared/AppShell.tsx:24-32` | `src/test/App.test.tsx` (`records a local cold-ready performance mark without calling fetch or localStorage`) | Passed. Local `vocab-builder:cold-ready` mark recorded once via `performance.mark` / `performance.now()`; `fetch` and `localStorage` spies uncalled. |
| E01-REQ-07 | `.github/workflows/ci.yml:1-35` | YAML inspection + local `npm run lint && npm run typecheck && npm test && npm run build` | Workflow triggers on `pull_request` to `develop` and `main` on Node `"24"`, running `npm ci`, lint, typecheck, test, build. Local run passed on Node `v23.8.0`; Node 24 CI run is `NOT VERIFIED` until pushed to GitHub. |
| E01-REQ-08 | `.github/workflows/deploy.yml:39-41` | Direct YAML inspection | `node-version: "24"` updated; `on.push.branches: ["main"]`, `permissions`, `concurrency`, and `has_app` guard preserved. GitHub Pages deploy is `NOT VERIFIED` until merged to `main`. |
| E01-REQ-09 | `.github/workflows/ci.yml:22-35` | YAML inspection | No `continue-on-error` flags; any failing step exits non-zero. |
| INV-2 | `vite.config.ts:5`, `src/` scan | `npm run build` + grep scan | Static `/vocab-builder/` bundle, zero backend calls/secrets. |
| INV-5 | `src/shared/useKeyBindings.ts`, `src/shared/AppShell.tsx:62-97` | RTL keyboard tests + `StrictMode` focus-management test | Keyboard route navigation, skip-to-content button (does not clobber hash router), visible `:focus-visible` outline, and focus moves to `<main>` only on actual route transitions. Live browser traversal is `NOT VERIFIED`. |

## Review

- **Level requested / executed:** `medium` (independent two-pass review via `research` subagent `da48ca79-e268-4ef8-ab7b-62edcebb3991`, fallback from named reviewer target to session subagent model).
- **Verdict:** 0 Critical, 0 High, 0 Medium, 2 Low (both confirmed and fixed in one pass with regression tests), 1 advisory note for `E03`/`E04`.
- **Fixed findings:**
  1. `src/shared/routes.ts`: `parseHashRoute('#//')` collapsed to `/` instead of returning `not-found`. Added `withoutHash.startsWith('//')` guard and `#//` test case in `src/shared/routes.test.ts`.
  2. `src/shared/AppShell.tsx`: `hasMountedRef` focused `<main>` on initial mount under `<StrictMode>` and on same-route re-renders. Replaced with `prevRouteKeyRef` keyed on `routeKey` and added `<StrictMode>` focus regression test in `src/test/App.test.tsx`.
- **Advisory (deferred to `E03`/`E04`, not a Story 1.1 defect):** Independent `window` `keydown` listeners across multiple `useKeyBindings` callers will both fire on overlapping keys unless child bindings prevent/override or a centralized binding registry is added when `E03`/`E04` introduce screen shortcuts.
- **Coverage gaps:** `git diff` against `208e4789e11d7e7381fae1a93cda5d0495d069f2` could not run inside sandbox (`xcode-select` permission error on `/var/db/xcode_select_link`); modified tracked files inspected directly. Live HTTP `vite preview` check blocked by sandbox loopback restriction (`EPERM`). Node 24 CI execution pending PR push.

## Follow-ups & Environment Notes

- Local verification ran on Node `v23.8.0` (`EBADENGINE` warnings emitted for `>=24` / LTS packages during `npm install`). `.nvmrc` (`24`) and `package.json` `"engines": { "node": ">=24" }` are set without `engine-strict=true`. Run `nvm install 24` when ready for `ts-fsrs` v6 (`E04`).
- Pushing `.github/workflows/ci.yml` and `.github/workflows/deploy.yml` requires a GitHub token / `gh` CLI auth with `workflow` scope.
- `AGENTS.md` was refreshed with the scaffolded layout, scripts, Node 24 pin, and `.github/workflows/ci.yml` details.
