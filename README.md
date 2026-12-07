# melancholy v2

A minimal, Clear-inspired idea and project tracker powered by **Rivet Actors**, a unified **AI Resource Pool** (tokens + machines), and an **Auto-Drive** scheduler that pushes dozens of projects forward in parallel.

Self-host the control plane and lightweight 2c4g Pi strategist on a single **2 vCPU / 4 GB RAM** server via Docker Compose, and connect your Macs or Linux dev machines over zero-inbound-port outbound WebSockets using Rivet's **`sandbox-agent`** (Claude Code, Codex, OpenCode, Amp, Pi) with per-project `git worktree` isolation.

## Core Concepts

1. **Clear Priority List (`/`)**: One calm, single-column list for you and your org. Capture an idea in one line, drag to rank priority, and see only **Needs you**, **Active**, **Ideas & Paused**, and **Done**.
2. **AI Resource Pool (`/resources`)**: Pool your LLM API keys (AES-GCM encrypted with daily token caps) and connected coding machines (`maxSlots`, live capabilities, `default` vs `auto` approval policy) in one place.
3. **Auto-Drive Engine**: Configurable (`aggressive` by default, or `conservative` / `off`). Under `aggressive`, capturing a new idea immediately runs a bounded lightweight pass on your 2c4g server to draft a Living Brief and identify the next decision or milestone; active coding projects automatically lease idle machine slots by list rank.
4. **Human-in-the-Loop Guardrails**: Pending decisions, `sandbox-agent` tool approvals, and repeated failures automatically surface to **Needs you** and trigger Web Push alerts.

## Stack

| Layer | Implementation |
| --- | --- |
| Actors & SQLite State | [RivetKit 3.1](https://rivet.dev/) (`WorkspaceActor`, `ResourcePoolActor`, `ProjectActor`) |
| HTTP / SSE / Tunnel | Node.js 22+, Hono, `ws` outbound WebSocket tunnel |
| Frontend | Vite, React 19, TypeScript, shadcn/ui, Inter & IBM Plex Mono |
| 2c4g Lightweight Agent | Built-in Pi strategist (bounded step contract) |
| Coding Machine Runner | [`packages/runner`](packages/runner/README.md) wrapping [`sandbox-agent`](https://rivet.dev/sandbox-agent/docs/) + `git worktree` |
| Deployment | Docker Compose (`rivetdev/engine` + `melancholy` + `Caddy`) |

## Local Development

```sh
npm ci
cp .env.example .env
# Edit .env and set WORKSPACE_KEY (32+ chars) and MASTER_KEY (64 hex chars)
npm run dev
```

- API & Rivet Actors: `http://127.0.0.1:3017` (embedded Rivet control plane on `127.0.0.1:6420`)
- Frontend dev server: `http://127.0.0.1:5173`

Sign in with your `WORKSPACE_KEY` as the owner, then add an LLM key or connect a coding machine under **AI Resources** (`/resources`).

## Self-Hosting on a 2c4g Server

```sh
cd deploy
cp ../.env.example .env
# Add DOMAIN=your.domain, RIVET_TOKEN=$(openssl rand -hex 32),
# WORKSPACE_KEY=$(openssl rand -hex 24), MASTER_KEY=$(openssl rand -hex 32)
docker compose up -d rivet
curl -X PUT "http://127.0.0.1:6420/pools/default?namespace=default" \
  -H "Authorization: Bearer $RIVET_TOKEN" \
  -H "Content-Type: application/json" -d '{}'
docker compose up -d
```

For off-box durability on a single VPS, point `object_storage.primary` in [`deploy/rivet.json`](deploy/rivet.json) at Cloudflare R2 or any S3-compatible bucket.

## Connecting a Coding Machine

Create a machine in **AI Resources → Machines** to get a one-time `MELANCHOLY_RUNNER_TOKEN`, then run on your Mac or Linux machine:

```sh
export MELANCHOLY_RUNNER_TOKEN="mlr_..."
node packages/runner/bin.mjs \
  --url https://your.domain \
  --slots 2 \
  --permission default
```

## Checks

```sh
npm run typecheck
npm run build
npm test
npm run test:runner
npm run test:e2e
```

## Documentation

- [Architecture](docs/architecture.md)
- [Design](docs/design.md)
- [Machine Runner](packages/runner/README.md)
