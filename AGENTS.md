<!-- Verified 2026-12-30 on feat/e01-story-1-1-app-shell (Node v23.8.0 locally; CI/deploy target Node 24). -->

# vocab-builder

Adaptive English vocabulary builder: estimates a user's baseline with an intro placement quiz, builds a learner profile, and teaches frequency-ranked word tiers with spaced repetition. Stack: Vite + React + TypeScript static build deployed to GitHub Pages at `https://www.maxwellcsmith.com/vocab-builder/`, with local-first IndexedDB storage behind an exportable/sync-ready interface (Dexie storage lands in E01 Story 1.2). Planning artifacts and tickets live in `_bmad-output/`.

## Policy

- Branching and PRs: do all work on feature branches and merge into `develop` via pull requests with a passing CI pipeline — never push feature work directly to `develop` or `main` (`main` deploys to GitHub Pages via PR from `develop`).
- Keep this repository safe for public hosting: never commit secrets, tokens, or API keys in source or client bundles.
- Never commit `_bmad/custom/*.user.toml` — personal BMad overrides stay local (gitignored by `_bmad/custom/.gitignore`).
- Do not modify `.agents/skills/` or `skills-lock.json` by hand — manage BMad skills via `npx skills` and `_bmad/scripts/` via `bmad` setup.

## Where things are

- BMad project config: `_bmad/config.toml` (`output_folder = _bmad-output`, `repo_topology = monorepo`).
- Planning docs, architecture, specs, and tickets: `_bmad-output/`.
- App shell & shared utilities: `src/App.tsx`, `src/main.tsx`, `src/index.css`, `src/shared/` (`routes.ts`, `useHashRoute.ts`, `useKeyBindings.ts`, `diagnostics.ts`, `AppShell.tsx`).
- Tests: `src/shared/*.test.ts` and `src/test/*.test.tsx` (Vitest + jsdom + React Testing Library).
- GitHub Pages build & deploy workflow: `.github/workflows/deploy.yml` (Node 24; builds `dist/` when `package.json` exists).
- PR CI workflow: `.github/workflows/ci.yml` (Node 24; runs `npm ci`, lint, typecheck, test, build on PRs to `develop` and `main`).
- Node version pin: `.nvmrc` (`24`) and `package.json` `"engines": { "node": ">=24" }` (no `engine-strict=true`, so older local Node shows warnings without blocking).

## Running and verifying

- App commands (match `.github/workflows/ci.yml`):
  - `npm ci` — clean install from `package-lock.json`
  - `npm run dev` — local Vite dev server
  - `npm run lint` — ESLint flat config (`eslint .`)
  - `npm run typecheck` — `tsc --noEmit && tsc -p tsconfig.node.json --noEmit`
  - `npm test` — `vitest run`
  - `npm run build` — `vite build` (outputs static `dist/` with `base: '/vocab-builder/'`)
- CI (`.github/workflows/ci.yml`) and Pages deploy (`.github/workflows/deploy.yml`) both run on Node 24.
- GitHub Pages serves this project repo at `/vocab-builder/`; `vite.config.ts` sets `base: '/vocab-builder/'` so asset URLs stay prefixed and do not 404.

## Conventions that differ from defaults

- Storage (v1) is local-first IndexedDB with JSON export/import; isolate persistence behind a storage interface so a future cloud sync backend (e.g., Supabase) can plug in without rewriting UI/quiz logic.
- Dictionary/lexicon data must ship as static, chunked/lazy-loaded assets compatible with GitHub Pages — do not assume a runtime backend or database server.

## Known pitfalls

- Avoid `localStorage` for per-word progress or dictionary data; plan for tens to hundreds of thousands of entries using IndexedDB and chunked JSON shards.
- Running `_bmad` / `.agents/skills/bmad/scripts/*` via `uv run` in a restricted shell may fail trying to inspect miniforge Python; use `uv run --python /opt/homebrew/bin/python3 ...` if that occurs.
