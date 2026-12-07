# Melancholy v2 Architecture

```text
Web (Clear PWA) / Future SwiftUI iOS App
        │  HTTPS + SSE (/api/events)
        ▼
┌────────────────────────────────────────────────────────┐
│ 2c4g VPS (Docker Compose)                              │
│  Caddy ──▶ melancholy-server (Node.js + Hono)          │
│              ├── WorkspaceActor   (Rivet SQLite)       │
│              ├── ResourcePoolActor (Rivet SQLite)      │
│              ├── ProjectActor × N (Rivet SQLite)       │
│              └── Built-in Pi Worker (2c4g light steps) │
│                     ▲                                  │
│                     │ rivetdev/engine (local / R2/S3)  │
└─────────────────────▲──────────────────────────────────┘
                      │ Outbound WebSocket (/ws/runner)
            packages/runner (Mac / Linux)
              ├── git worktree per projectId
              └── local sandbox-agent (Claude/Codex/OpenCode/Amp/Pi)
```

## Actors (`server/actors/`)

1. **`WorkspaceActor`** (`server/actors/workspace.ts`):
   - Owns authentication (bootstrap `WORKSPACE_KEY`, PBKDF2-SHA256 passwords, 256-bit HttpOnly SameSite=Strict sessions, one-use 7-day invites), workspace settings (`defaultAutoDrive` defaulting to `aggressive`, cooldown, failure escalation threshold, global daily token cap), push subscriptions, and the Clear priority index (`projects` ordered by `rank`).
2. **`ResourcePoolActor`** (`server/actors/resources.ts`):
   - Owns registered coding `machines` (SHA-256 hashed runner tokens, live capabilities, `max_slots`, `permission_mode`), AES-GCM encrypted `token_accounts` (sealed with `MASTER_KEY` + account ID AAD, never returned in snapshots), active execution `leases` with TTL expiry, and an idempotent `usage_ledger` keyed by `run_id`.
3. **`ProjectActor`** (`server/actors/project.ts`):
   - One isolated SQLite database per project: Living Brief, repo/branch metadata, `sandbox-agent` session ID, isolated worktree path, consecutive failure counter, ordered timeline `events` (deduplicated by `UNIQUE(run_id, event_index)`), and interactive `approval` records.

## Auto-Drive Scheduler (`server/runtime/scheduler.ts`)

- Runs on a 15-second cadence and wakes immediately when ideas are captured, reordered, unpaused, or when a machine heartbeats.
- Under the default `aggressive` policy, capturing a new idea immediately starts a bounded lightweight pass on the 2c4g server to draft a Living Brief and either propose the next step or surface a sharp decision to `needs_you` (+ Web Push).
- Coding projects (or projects with a linked Git repository) acquire a slot lease on an online machine and run through `SandboxAgent.connect({ fetch: createTunnelFetch(machineId) })` over the outbound WebSocket tunnel.
- Consecutive failures reaching `maxConsecutiveFailures` automatically escalate the project to `needs_you` and stop retrying until a human intervenes.

## Machine Runner (`packages/runner/`)

- Opens an outbound WebSocket to `/ws/runner` with `Authorization: Bearer <token>` — no public ports required on developer machines.
- Multiplexes HTTP/SSE requests (`tunnel-req` / `tunnel-res-*`) directly to local `sandbox-agent`, and handles `worktree.prepare` RPCs to isolate every concurrent project in its own `git worktree` and branch (`melancholy/<projectId>`).
- Native `sandbox-agent` permission requests default to human approval (`needs_you` card + Web Push), unless the machine operator explicitly sets `--permission auto`.
