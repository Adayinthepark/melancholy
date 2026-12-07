# `@melancholy/runner`

Connect a Mac or Linux development machine to a Melancholy v2 server with **zero inbound ports**.

## How it works

1. Starts or attaches to Rivet's [`sandbox-agent`](https://rivet.dev/sandbox-agent/docs/) locally on `127.0.0.1`, giving Melancholy one unified API across **Claude Code, Codex, OpenCode, Amp, and Pi**.
2. Opens an **outbound WebSocket tunnel** (`/ws/runner`) to your 2c4g Melancholy server authenticated with a per-machine Bearer token.
3. Isolates each concurrent project in its own **`git worktree`** under `~/.local/state/melancholy-runner/worktrees/<projectId>`, so a single machine can safely advance multiple projects in parallel.
4. Defaults to `permission: "default"` — sensitive tool approvals from `sandbox-agent` bubble up to the **Needs You** section in Melancholy's Clear list (and trigger Web Push) until a human approves or rejects. Operators can explicitly opt into `--permission auto` per machine.

## Quick start

Register a machine in **Resources → Machines** to obtain a one-time `MELANCHOLY_RUNNER_TOKEN`, then run:

```sh
export MELANCHOLY_RUNNER_TOKEN="mlr_..."
node packages/runner/bin.mjs \
  --url https://your-melancholy.example \
  --slots 2 \
  --permission default
```

To attach to an already running `sandbox-agent` daemon (e.g. inside Docker):

```sh
node packages/runner/bin.mjs \
  --url https://your-melancholy.example \
  --sandbox-url http://127.0.0.1:2468 \
  --slots 3
```
