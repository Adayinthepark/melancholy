# melancholy v2

Read `README.md`, `docs/architecture.md`, and `docs/design.md` before changing runtime behavior.
Product scope: a Clear-inspired minimal idea & project tracker backed by Rivet Actors, a unified AI Resource Pool (tokens + machines), and an Auto-Drive scheduler (configurable, aggressive by default).

- Backend: Node.js 22+, Hono, RivetKit 3 (`WorkspaceActor`, `ResourcePoolActor`, `ProjectActor`), per-actor SQLite.
- Frontend: Vite, React 19, TypeScript, installed shadcn/ui primitives under `web/src/components/ui`.
- Machine runner: `packages/runner`, outbound WebSocket tunnel to `sandbox-agent` with per-project `git worktree` isolation.
- Deployment: self-hosted 2c4g VPS via `deploy/docker-compose.yml` (`rivetdev/engine`, `melancholy`, `Caddy`).
- Keep the neutral grayscale palette and restrained typography in `docs/design.md`.
- Never insert mock conversations, fake connected states, marketing hero sections, or decorative AI motifs into the production UI.
- Preserve per-project `sandbox-agent` session IDs, durable event deduplication (`run_id`, `event_index`), AES-GCM secret sealing, and idempotent usage accounting.
- Never pass `PORT` into embedded Rivet local services; use `MELANCHOLY_PORT`.
- Never commit `.env`, runner tokens, or `.melancholy-data/`.
- Run `npm run typecheck`, `npm run build`, `npm test`, `npm run test:runner`, and `npm run test:e2e` for changes to runtime behavior.
