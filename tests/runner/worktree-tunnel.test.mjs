import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { execFileSync } from "node:child_process";
import { WebSocketServer } from "ws";
import { prepareWorktree } from "../../packages/runner/worktree.mjs";
import { createRunnerClient } from "../../packages/runner/bin.mjs";

test("prepareWorktree isolates concurrent projects into separate git worktrees and is idempotent", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "melancholy-wt-"));
  try {
    const repoDir = path.join(tmp, "source-repo");
    const stateDir = path.join(tmp, "runner-state");
    await fs.mkdir(repoDir, { recursive: true });
    execFileSync("git", ["init", "-b", "main"], { cwd: repoDir });
    execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: repoDir });
    execFileSync("git", ["config", "user.name", "Test"], { cwd: repoDir });
    await fs.writeFile(path.join(repoDir, "README.md"), "# demo\n", "utf8");
    execFileSync("git", ["add", "."], { cwd: repoDir });
    execFileSync("git", ["commit", "-m", "init"], { cwd: repoDir });

    const wtA = await prepareWorktree({ stateDir, projectId: "proj-alpha", repoUrl: repoDir });
    const wtB = await prepareWorktree({ stateDir, projectId: "proj-beta", repoUrl: repoDir });
    const wtA2 = await prepareWorktree({ stateDir, projectId: "proj-alpha", repoUrl: repoDir });

    assert.equal(wtA.kind, "git-worktree");
    assert.equal(wtB.kind, "git-worktree");
    assert.notEqual(wtA.cwd, wtB.cwd);
    assert.equal(wtA.cwd, wtA2.cwd);

    // Mutating file in alpha does not affect beta
    await fs.writeFile(path.join(wtA.cwd, "alpha.txt"), "only alpha\n", "utf8");
    const betaFiles = await fs.readdir(wtB.cwd);
    assert.ok(!betaFiles.includes("alpha.txt"));

    // Non-git project gets isolated directory
    const dirC = await prepareWorktree({ stateDir, projectId: "proj-idea" });
    assert.equal(dirC.kind, "directory");
    assert.ok((await fs.stat(dirC.cwd)).isDirectory());
  } finally {
    await fs.rm(tmp, { recursive: true, force: true });
  }
});

test("createRunnerClient tunnels HTTP and RPC requests over outbound WebSocket", async () => {
  const tmp = await fs.mkdtemp(path.join(os.tmpdir(), "melancholy-tunnel-"));
  const mockSandbox = http.createServer((req, res) => {
    if (req.url === "/v1/agents") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ agents: ["claude", "codex", "mock"] }));
      return;
    }
    if (req.url === "/v1/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ status: "ok" }));
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });

  await new Promise((resolve) => mockSandbox.listen(0, "127.0.0.1", resolve));
  const sandboxPort = mockSandbox.address().port;

  let tunnelServer;
  let runner;
  try {
    const serverReady = new Promise((resolve) => {
      tunnelServer = http.createServer();
      const wss = new WebSocketServer({ server: tunnelServer, path: "/ws/runner" });
      wss.on("connection", (ws, req) => {
        assert.equal(req.headers.authorization, "Bearer test-runner-token");
        ws.on("message", (raw) => {
          const msg = JSON.parse(String(raw));
          if (msg.type === "heartbeat") {
            resolve({ ws, heartbeat: msg });
          }
        });
      });
      tunnelServer.listen(0, "127.0.0.1");
    });

    await new Promise((r) => setTimeout(r, 50));
    const serverPort = tunnelServer.address().port;

    runner = await createRunnerClient({
      url: `http://127.0.0.1:${serverPort}`,
      token: "test-runner-token",
      sandboxBaseUrl: `http://127.0.0.1:${sandboxPort}`,
      stateDir: tmp,
      maxSlots: 3,
      permissionMode: "default",
    });

    const { ws, heartbeat } = await serverReady;
    assert.deepEqual(heartbeat.agents, ["claude", "codex", "mock"]);
    assert.equal(heartbeat.maxSlots, 3);

    // Send a tunneled HTTP request to /v1/health
    const healthResp = await new Promise((resolve, reject) => {
      const chunks = [];
      let status = 0;
      const onMsg = (raw) => {
        const msg = JSON.parse(String(raw));
        if (msg.id !== "req-1") return;
        if (msg.type === "tunnel-res-head") status = msg.status;
        else if (msg.type === "tunnel-res-chunk") chunks.push(Buffer.from(msg.data, "base64"));
        else if (msg.type === "tunnel-res-end") {
          ws.off("message", onMsg);
          resolve({ status, body: Buffer.concat(chunks).toString("utf8") });
        } else if (msg.type === "tunnel-res-error") {
          ws.off("message", onMsg);
          reject(new Error(msg.error));
        }
      };
      ws.on("message", onMsg);
      ws.send(JSON.stringify({ type: "tunnel-req", id: "req-1", method: "GET", path: "/v1/health" }));
    });
    assert.equal(healthResp.status, 200);
    assert.deepEqual(JSON.parse(healthResp.body), { status: "ok" });

    // Send an RPC worktree.prepare request
    const rpcResp = await new Promise((resolve, reject) => {
      const onMsg = (raw) => {
        const msg = JSON.parse(String(raw));
        if (msg.type === "rpc-res" && msg.id === "rpc-1") {
          ws.off("message", onMsg);
          if (msg.error) reject(new Error(msg.error));
          else resolve(msg.result);
        }
      };
      ws.on("message", onMsg);
      ws.send(
        JSON.stringify({
          type: "rpc-req",
          id: "rpc-1",
          method: "worktree.prepare",
          params: { projectId: "proj-rpc-1" },
        }),
      );
    });
    assert.equal(rpcResp.kind, "directory");
    assert.ok(rpcResp.cwd.includes("proj-rpc-1"));
  } finally {
    runner?.close();
    tunnelServer?.close();
    mockSandbox.close();
    await fs.rm(tmp, { recursive: true, force: true });
  }
});
