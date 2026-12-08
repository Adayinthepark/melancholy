#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import WebSocket from "ws";
import { SandboxAgent } from "sandbox-agent";
import { local } from "sandbox-agent/local";
import { prepareWorktree } from "./worktree.mjs";

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") {
      args.help = true;
      continue;
    }
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        args[key] = next;
        i++;
      } else {
        args[key] = true;
      }
    }
  }
  return args;
}

function computeDynamicSlots() {
  const totalGb = os.totalmem() / (1024 ** 3);
  const freeGb = os.freemem() / (1024 ** 3);
  const ramCap = Math.max(1, Math.min(8, Math.floor(totalGb / 6)));
  if (freeGb < 2.5) return 1;
  return ramCap;
}

function loadConfig(args) {
  let fileCfg = {};
  if (args.config) {
    fileCfg = JSON.parse(fs.readFileSync(path.resolve(String(args.config)), "utf8"));
  }
  const url = String(args.url || fileCfg.url || process.env.MELANCHOLY_URL || "").replace(/\/$/, "");
  const token = String(fileCfg.token || process.env.MELANCHOLY_RUNNER_TOKEN || "");
  const sandboxUrl = args["sandbox-url"] || fileCfg.sandboxUrl || process.env.SANDBOX_AGENT_URL || "";
  const stateDir = path.resolve(
    String(
      args["state-dir"] ||
        fileCfg.stateDir ||
        path.join(os.homedir(), ".local", "state", "melancholy-runner"),
    ),
  );
  const rawSlots = args.slots ?? fileCfg.maxSlots;
  const maxSlots = rawSlots ? Math.max(1, Number(rawSlots)) : 0;
  const permissionMode =
    (args.permission || fileCfg.permissionMode) === "auto" ? "auto" : "default";
  const defaultRepo = args.repo || fileCfg.defaultRepo || "";
  const agents = args.agents
    ? String(args.agents)
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : Array.isArray(fileCfg.agents)
      ? fileCfg.agents
      : [];

  return { url, token, sandboxUrl, stateDir, maxSlots, permissionMode, defaultRepo, agents };
}

export async function createRunnerClient({
  url,
  token,
  sandboxBaseUrl,
  stateDir,
  maxSlots = 0,
  permissionMode = "default",
  defaultRepo = "",
  agents = [],
}) {
  const wsUrl = url.replace(/^http/, "ws") + "/ws/runner";
  const activeAborts = new Map();
  let ws = null;
  let hbTimer = null;
  let reconnectTimer = null;
  let closed = false;
  let detectedAgents = agents.length ? agents : ["claude", "codex"];

  async function refreshAgents() {
    if (agents.length) return;
    try {
      const res = await fetch(`${sandboxBaseUrl}/v1/agents`);
      if (res.ok) {
        const data = await res.json();
        const list = Array.isArray(data.agents)
          ? data.agents.map((a) => (typeof a === "string" ? a : a.id || a.name)).filter(Boolean)
          : [];
        if (list.length) detectedAgents = list;
      }
    } catch {
      /* keep defaults */
    }
  }

  function sendJson(obj) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(obj));
    }
  }

  async function handleTunnelRequest(msg) {
    const { id, method, path: reqPath, headers, body } = msg;
    const controller = new AbortController();
    activeAborts.set(id, controller);
    try {
      const targetUrl = `${sandboxBaseUrl}${reqPath.startsWith("/") ? reqPath : "/" + reqPath}`;
      const filteredHeaders = { ...(headers || {}) };
      delete filteredHeaders.host;
      delete filteredHeaders["content-length"];

      const res = await fetch(targetUrl, {
        method,
        headers: filteredHeaders,
        body: body ? Buffer.from(body, "base64") : undefined,
        signal: controller.signal,
      });

      const resHeaders = {};
      res.headers.forEach((v, k) => {
        resHeaders[k] = v;
      });
      sendJson({ type: "tunnel-res-head", id, status: res.status, headers: resHeaders });

      if (res.body) {
        const reader = res.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength) {
            sendJson({
              type: "tunnel-res-chunk",
              id,
              data: Buffer.from(value).toString("base64"),
            });
          }
        }
      }
      sendJson({ type: "tunnel-res-end", id });
    } catch (err) {
      if (!controller.signal.aborted) {
        sendJson({
          type: "tunnel-res-error",
          id,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    } finally {
      activeAborts.delete(id);
    }
  }

  async function handleRpcRequest(msg) {
    const { id, method, params } = msg;
    try {
      let result;
      if (method === "worktree.prepare") {
        result = await prepareWorktree({
          stateDir,
          projectId: params?.projectId,
          repoUrl: params?.repoUrl,
          defaultRepo,
          branch: params?.branch,
        });
      } else if (method === "health.ping") {
        result = { ok: true, os: `${os.platform()}/${os.arch()}` };
      } else {
        throw new Error(`Unknown RPC method: ${method}`);
      }
      sendJson({ type: "rpc-res", id, result });
    } catch (err) {
      sendJson({
        type: "rpc-res",
        id,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  async function connect() {
    if (closed) return;
    await refreshAgents();
    ws = new WebSocket(wsUrl, {
      headers: { Authorization: `Bearer ${token}` },
    });

    ws.on("open", () => {
      const currentSlots = () => (maxSlots > 0 ? maxSlots : computeDynamicSlots());
      console.log(
        `[melancholy-runner] connected to ${wsUrl} (slots=${maxSlots > 0 ? maxSlots : `auto(${currentSlots()})`}, mode=${permissionMode})`,
      );
      const sendHb = () =>
        sendJson({
          type: "heartbeat",
          os: `${os.platform()}/${os.arch()}`,
          agents: detectedAgents,
          maxSlots: currentSlots(),
          permissionMode,
        });
      sendHb();
      hbTimer = setInterval(sendHb, 20_000);
    });

    ws.on("message", (raw) => {
      let msg;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (msg.type === "tunnel-req") {
        void handleTunnelRequest(msg);
      } else if (msg.type === "tunnel-abort") {
        const ctrl = activeAborts.get(msg.id);
        if (ctrl) {
          ctrl.abort();
          activeAborts.delete(msg.id);
        }
      } else if (msg.type === "rpc-req") {
        void handleRpcRequest(msg);
      }
    });

    ws.on("close", (code, reason) => {
      if (hbTimer) clearInterval(hbTimer);
      hbTimer = null;
      for (const ctrl of activeAborts.values()) ctrl.abort();
      activeAborts.clear();
      if (!closed) {
        console.warn(`[melancholy-runner] disconnected (${code} ${String(reason)}), reconnecting in 3s…`);
        reconnectTimer = setTimeout(() => void connect(), 3_000);
      }
    });

    ws.on("error", (err) => {
      console.warn(`[melancholy-runner] socket error: ${err.message}`);
    });
  }

  await connect();

  return {
    close() {
      closed = true;
      if (hbTimer) clearInterval(hbTimer);
      if (reconnectTimer) clearTimeout(reconnectTimer);
      for (const ctrl of activeAborts.values()) ctrl.abort();
      activeAborts.clear();
      ws?.close();
    },
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log(`Usage: melancholy-runner --url https://your-server [--config ./runner.json] [--slots 2] [--permission default|auto] [--repo /path/to/repo] [--sandbox-url http://127.0.0.1:2468]
Environment: MELANCHOLY_RUNNER_TOKEN (required if not in --config)`);
    process.exit(0);
  }
  const cfg = loadConfig(args);
  if (!cfg.url || !cfg.token) {
    console.error("Missing --url or MELANCHOLY_RUNNER_TOKEN (or --config). Run with --help.");
    process.exit(1);
  }

  let localSandbox = null;
  let sandboxBaseUrl = cfg.sandboxUrl;
  if (!sandboxBaseUrl) {
    console.log("[melancholy-runner] starting embedded local sandbox-agent…");
    localSandbox = await SandboxAgent.start({ sandbox: local() });
    const match = String(localSandbox.sandboxId || "").match(/https?:\/\/[^\s]+|127\.0\.0\.1:\d+/);
    sandboxBaseUrl = match
      ? match[0].startsWith("http")
        ? match[0]
        : `http://${match[0]}`
      : "http://127.0.0.1:2468";
  }

  const runner = await createRunnerClient({
    url: cfg.url,
    token: cfg.token,
    sandboxBaseUrl,
    stateDir: cfg.stateDir,
    maxSlots: cfg.maxSlots,
    permissionMode: cfg.permissionMode,
    defaultRepo: cfg.defaultRepo,
    agents: cfg.agents,
  });

  const shutdown = async () => {
    runner.close();
    if (localSandbox) await localSandbox.destroySandbox().catch(() => {});
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

const isEntry = process.argv[1] && process.argv[1].endsWith("packages/runner/bin.mjs");
if (isEntry) {
  void main();
}
