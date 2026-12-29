# vocab-builder

An adaptive English vocabulary learning app that estimates your baseline with an intro placement quiz, builds a learner profile, and guides you through frequency-ranked word tiers with spaced repetition.

## Live Site (planned)

Deployed via GitHub Pages at: `https://www.maxwellcsmith.com/vocab-builder/`

> **Setup note:** In the GitHub repo settings (**Settings → Pages → Build and deployment**), set **Source** to **GitHub Actions**. Once the Vite app is scaffolded (`package.json` + `npm run build` → `dist/`), pushes to `main` automatically build and deploy.

## Decisions

- **Frontend:** Vite + React + TypeScript (static build for GitHub Pages)
- **Storage (v1):** Local-first in **IndexedDB** with JSON export/import, structured behind a clean storage interface so cloud sync (e.g., Supabase) can be added later
- **Planning & workflow:** [BMad Method](https://github.com/bmad-code-org/BMAD-METHOD) (`core-tools` + `method` v7.3.0), single-repo (`monorepo`) layout

## Repository Layout

- `_bmad/` — BMad runtime configuration and helper scripts (`_bmad/custom/` ignores personal overrides)
- `_bmad-output/` — BMad planning artifacts, architecture docs, specs, and tickets
- `.agents/skills/` — Project-scoped BMad skills (`skills-lock.json` tracks installed versions)
- `.github/workflows/deploy.yml` — GitHub Actions workflow for building and deploying `dist/` to GitHub Pages

## Next Steps

1. Run `bmad-project-context` to set up `AGENTS.md` (or update it once the app is scaffolded).
2. Plan the product brief, PRD, UX, and architecture with BMad (`bmad-agent-analyst` / `bmad-agent-pm` / `bmad-agent-ux-designer` / `bmad-agent-architect`).
3. Slice into epics and stories (`bmad-agent-po`) and implement (`bmad-agent-dev`).
