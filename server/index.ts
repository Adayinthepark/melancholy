import fs from "node:fs";
import path from "node:path";
import { createServer } from "node:http";
import { Hono } from "hono";
import { streamSSE } from "hono/streaming";
import { getRequestListener } from "@hono/node-server";
import { WebSocketServer } from "ws";
import { createClient } from "rivetkit/client";
import { registry, type AppRegistry } from "./registry.js";
import { parseCookie, sessionCookieHeader } from "./lib/auth.js";
import { getVapidPublicKey } from "./lib/push.js";
import { readProjectFile, saveProjectFile } from "./lib/files.js";
import { liveBus, type LiveUpdateEvent } from "./runtime/events.js";
import { attachMachineSocket } from "./runtime/tunnel.js";
import { resolvePendingPermission } from "./runtime/sandbox-bridge.js";
import { fleetTick, markRunCancelled, runProjectStep } from "./runtime/scheduler.js";
import type {
  AutoDriveMode,
  CodingAgentName,
  ExecutionKind,
  Member,
  ProjectStatus,
  TokenProvider,
  Visibility,
  WorkspaceAutoDrive,
} from "../shared/types.js";

function loadDotEnv() {
  const envPath = path.resolve(process.cwd(), ".env");
  if (!fs.existsSync(envPath)) return;
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (key && process.env[key] === undefined) {
      process.env[key] = val;
    }
  }
}

loadDotEnv();

const PORT = Number(process.env.MELANCHOLY_PORT || process.env.PORT || 3017);
const SCOPE_KEY = process.env.WORKSPACE_ACTOR_KEY || "default";

export function createApp(client: ReturnType<typeof createClient<AppRegistry>>) {
  const app = new Hono();

  const workspace = () => client.workspace.getOrCreate([SCOPE_KEY]);
  const resources = () => client.resources.getOrCreate([SCOPE_KEY]);
  const project = (id: string) => client.project.getOrCreate([id]);

  async function requireMember(c: { req: { header: (k: string) => string | undefined } }): Promise<Member | null> {
    const cookie = parseCookie(c.req.header("cookie"), "melancholy_session");
    const auth = c.req.header("authorization");
    const bearer = auth?.startsWith("Bearer ") ? auth.slice(7).trim() : null;
    const token = cookie || bearer;
    if (!token) return null;
    return workspace().verifySession(token);
  }

  function isSecureReq(c: { req: { header: (k: string) => string | undefined; url: string } }): boolean {
    return (
      c.req.header("x-forwarded-proto") === "https" ||
      c.req.url.startsWith("https://")
    );
  }

  app.get("/api/health", (c) => c.json({ ok: true, version: "2.0.0" }));

  // Auth routes
  app.post("/api/auth/login", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      key?: string;
      username?: string;
      password?: string;
    };
    try {
      const result = body.key
        ? await workspace().loginWithWorkspaceKey(body.key)
        : await workspace().loginWithPassword({
            username: body.username || "",
            password: body.password || "",
          });
      c.header("Set-Cookie", sessionCookieHeader(result.token, isSecureReq(c)));
      return c.json({ member: result.member });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Unauthorized" }, 401);
    }
  });

  app.post("/api/auth/redeem", async (c) => {
    const body = (await c.req.json().catch(() => ({}))) as {
      code?: string;
      username?: string;
      name?: string;
      password?: string;
    };
    try {
      const result = await workspace().redeemInvite({
        code: body.code || "",
        username: body.username || "",
        name: body.name || "",
        password: body.password || "",
      });
      c.header("Set-Cookie", sessionCookieHeader(result.token, isSecureReq(c)));
      return c.json({ member: result.member }, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Failed to redeem invite" }, 400);
    }
  });

  app.post("/api/auth/logout", async (c) => {
    const token = parseCookie(c.req.header("cookie"), "melancholy_session");
    if (token) await workspace().logout(token);
    c.header("Set-Cookie", sessionCookieHeader("", isSecureReq(c), 0));
    return c.json({ ok: true });
  });

  // Realtime SSE stream for browser clients
  app.get("/api/events", async (c) => {
    const me = await requireMember(c);
    if (!me) return c.json({ error: "Unauthorized" }, 401);
    return streamSSE(c, async (stream) => {
      await stream.writeSSE({ event: "ready", data: JSON.stringify({ memberId: me.id }) });
      const onUpdate = (ev: LiveUpdateEvent) => {
        void stream.writeSSE({ event: "update", data: JSON.stringify(ev) });
      };
      liveBus.on("update", onUpdate);
      const ping = setInterval(() => {
        void stream.writeSSE({ event: "ping", data: String(Date.now()) });
      }, 25_000);
      await new Promise<void>((resolve) => {
        stream.onAbort(() => {
          clearInterval(ping);
          liveBus.off("update", onUpdate);
          resolve();
        });
      });
    });
  });

  // Workspace snapshot (Clear Home)
  app.get("/api/workspace", async (c) => {
    const me = await requireMember(c);
    if (!me) return c.json({ error: "Unauthorized" }, 401);
    const scope = (c.req.query("scope") as "all" | "mine" | "org" | undefined) || "all";
    const [settings, members, projects] = await Promise.all([
      workspace().getSettings(),
      workspace().listMembers(),
      workspace().listProjects({ viewerId: me.id, scope }),
    ]);
    const resSnapshot = await resources().getSnapshot(settings.globalDailyTokenLimit);
    return c.json({
      me,
      settings,
      members,
      projects,
      resources: resSnapshot,
      pushPublicKey: getVapidPublicKey(),
    });
  });

  app.put("/api/workspace/settings", async (c) => {
    const me = await requireMember(c);
    if (!me) return c.json({ error: "Unauthorized" }, 401);
    if (me.role !== "owner") return c.json({ error: "Owner required." }, 403);
    const body = (await c.req.json().catch(() => ({}))) as Partial<{
      name: string;
      defaultAutoDrive: WorkspaceAutoDrive;
      stepCooldownSec: number;
      maxConsecutiveFailures: number;
      globalDailyTokenLimit: number;
    }>;
    const settings = await workspace().updateSettings(body);
    return c.json({ settings });
  });

  app.put("/api/profile", async (c) => {
    const me = await requireMember(c);
    if (!me) return c.json({ error: "Unauthorized" }, 401);
    const body = (await c.req.json().catch(() => ({}))) as {
      name?: string;
      username?: string;
      password?: string;
    };
    try {
      const member = await workspace().updateProfile({ memberId: me.id, ...body });
      return c.json({ member });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Update failed" }, 400);
    }
  });

  // Team & invites
  app.get("/api/team/invites", async (c) => {
    const me = await requireMember(c);
    if (!me) return c.json({ error: "Unauthorized" }, 401);
    if (me.role !== "owner") return c.json({ error: "Owner required." }, 403);
    const invites = await workspace().listInvites();
    return c.json({ invites });
  });

  app.post("/api/team/invites", async (c) => {
    const me = await requireMember(c);
    if (!me) return c.json({ error: "Unauthorized" }, 401);
    if (me.role !== "owner") return c.json({ error: "Owner required." }, 403);
    const invite = await workspace().createInvite(me.id);
    return c.json({ invite }, 201);
  });

  app.delete("/api/team/members/:id", async (c) => {
    const me = await requireMember(c);
    if (!me) return c.json({ error: "Unauthorized" }, 401);
    if (me.role !== "owner") return c.json({ error: "Owner required." }, 403);
    await workspace().deactivateMember(c.req.param("id"));
    return c.json({ ok: true });
  });

  // Web Push subscription
  app.post("/api/push/subscribe", async (c) => {
    const me = await requireMember(c);
    if (!me) return c.json({ error: "Unauthorized" }, 401);
    const body = (await c.req.json().catch(() => ({}))) as {
      endpoint?: string;
      keys?: { p256dh?: string; auth?: string };
    };
    if (!body.endpoint || !body.keys?.p256dh || !body.keys?.auth) {
      return c.json({ error: "Invalid subscription." }, 400);
    }
    await workspace().savePushSubscription({
      memberId: me.id,
      endpoint: body.endpoint,
      p256dh: body.keys.p256dh,
      auth: body.keys.auth,
    });
    return c.json({ ok: true });
  });

  app.post("/api/push/unsubscribe", async (c) => {
    const me = await requireMember(c);
    if (!me) return c.json({ error: "Unauthorized" }, 401);
    const body = (await c.req.json().catch(() => ({}))) as { endpoint?: string };
    if (body.endpoint) await workspace().removePushSubscription(body.endpoint);
    return c.json({ ok: true });
  });

  // Projects (Clear list & detail)
  app.post("/api/projects", async (c) => {
    const me = await requireMember(c);
    if (!me) return c.json({ error: "Unauthorized" }, 401);
    const body = (await c.req.json().catch(() => ({}))) as {
      title?: string;
      visibility?: Visibility;
      repoUrl?: string | null;
      autoDrive?: AutoDriveMode;
      executionKind?: ExecutionKind;
      preferredAgent?: CodingAgentName | null;
    };
    try {
      const summary = await workspace().createProject({
        title: body.title || "",
        ownerId: me.id,
        visibility: body.visibility,
        repoUrl: body.repoUrl,
        autoDrive: body.autoDrive,
        executionKind: body.executionKind,
        preferredAgent: body.preferredAgent,
      });
      await project(summary.id).init({
        id: summary.id,
        title: summary.title,
        status: summary.status,
        autoDrive: summary.autoDrive,
        executionKind: summary.executionKind,
        preferredAgent: summary.preferredAgent,
        repoUrl: summary.repoUrl,
        latestSummary: summary.latestSummary,
        visibility: summary.visibility,
        ownerId: summary.ownerId,
        createdAt: summary.createdAt,
      });

      // Aggressive default: immediately kick off initial auto-drive pass for new active ideas
      if (summary.status === "active") {
        void runProjectStep(client, summary.id, "new idea captured").catch(() => {});
      }
      return c.json({ project: summary }, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Create failed" }, 400);
    }
  });

  app.post("/api/projects/reorder", async (c) => {
    const me = await requireMember(c);
    if (!me) return c.json({ error: "Unauthorized" }, 401);
    const body = (await c.req.json().catch(() => ({}))) as {
      orderedIds?: string[];
      statusPatch?: { id: string; status: ProjectStatus };
    };
    if (!Array.isArray(body.orderedIds)) {
      return c.json({ error: "orderedIds array required" }, 400);
    }
    await workspace().reorderProjects({
      orderedIds: body.orderedIds,
      statusPatch: body.statusPatch,
    });
    if (body.statusPatch) {
      await project(body.statusPatch.id).updateMeta({ status: body.statusPatch.status }).catch(() => {});
      if (body.statusPatch.status === "active") {
        void fleetTick(client).catch(() => {});
      }
    }
    return c.json({ ok: true });
  });

  app.get("/api/projects/:id", async (c) => {
    const me = await requireMember(c);
    if (!me) return c.json({ error: "Unauthorized" }, 401);
    const id = c.req.param("id");
    const detail = await project(id).getDetail();
    if (!detail) return c.json({ error: "Project not found" }, 404);
    if (detail.meta.visibility === "private" && detail.meta.ownerId !== me.id) {
      return c.json({ error: "Forbidden" }, 403);
    }
    return c.json(detail);
  });

  app.patch("/api/projects/:id", async (c) => {
    const me = await requireMember(c);
    if (!me) return c.json({ error: "Unauthorized" }, 401);
    const id = c.req.param("id");
    const existing = await project(id).getDetail();
    if (!existing) return c.json({ error: "Project not found" }, 404);
    if (existing.meta.visibility === "private" && existing.meta.ownerId !== me.id) {
      return c.json({ error: "Forbidden" }, 403);
    }
    const body = (await c.req.json().catch(() => ({}))) as Partial<{
      title: string;
      brief: string;
      repoUrl: string | null;
      branch: string | null;
      status: ProjectStatus;
      autoDrive: AutoDriveMode;
      executionKind: ExecutionKind;
      preferredAgent: CodingAgentName | null;
      dailyTokenLimit: number;
      nextStep: string;
      visibility: Visibility;
    }>;
    const meta = await project(id).updateMeta({
      ...body,
      consecutiveFailures: body.status === "active" ? 0 : undefined,
    });
    await workspace().syncProjectIndex({
      id,
      title: meta.title,
      status: meta.status,
      autoDrive: meta.autoDrive,
      executionKind: meta.executionKind,
      preferredAgent: meta.preferredAgent,
      repoUrl: meta.repoUrl,
      dailyTokenLimit: meta.dailyTokenLimit,
      nextStep: meta.nextStep,
      visibility: meta.visibility,
    });
    if (meta.status === "active") {
      void fleetTick(client).catch(() => {});
    }
    return c.json({ meta });
  });

  app.delete("/api/projects/:id", async (c) => {
    const me = await requireMember(c);
    if (!me) return c.json({ error: "Unauthorized" }, 401);
    const id = c.req.param("id");
    const existing = await project(id).getDetail();
    if (!existing) return c.json({ error: "Project not found" }, 404);
    if (existing.meta.ownerId !== me.id && me.role !== "owner") {
      return c.json({ error: "Forbidden" }, 403);
    }
    markRunCancelled(id);
    await workspace().deleteProject(id);
    return c.json({ ok: true });
  });

  app.post("/api/projects/:id/messages", async (c) => {
    const me = await requireMember(c);
    if (!me) return c.json({ error: "Unauthorized" }, 401);
    const id = c.req.param("id");
    const existing = await project(id).getDetail();
    if (!existing) return c.json({ error: "Project not found" }, 404);
    if (existing.meta.visibility === "private" && existing.meta.ownerId !== me.id) {
      return c.json({ error: "Forbidden" }, 403);
    }
    const body = (await c.req.json().catch(() => ({}))) as { text?: string; runNow?: boolean };
    const text = (body.text || "").trim();
    if (!text) return c.json({ error: "Message text is required" }, 400);

    const event = await project(id).appendEvent({
      kind: "human",
      authorId: me.id,
      authorName: me.name,
      text,
    });
    if (body.runNow !== false) {
      if (existing.meta.status === "idea" || existing.meta.status === "paused") {
        await project(id).updateMeta({ status: "active" });
        await workspace().syncProjectIndex({ id, status: "active" });
      }
      void runProjectStep(client, id, `human message: ${text.slice(0, 80)}`, { force: true }).catch(() => {});
    }
    return c.json({ event }, 201);
  });

  app.post("/api/projects/:id/run", async (c) => {
    const me = await requireMember(c);
    if (!me) return c.json({ error: "Unauthorized" }, 401);
    const id = c.req.param("id");
    const existing = await project(id).getDetail();
    if (!existing) return c.json({ error: "Project not found" }, 404);
    if (existing.meta.visibility === "private" && existing.meta.ownerId !== me.id) {
      return c.json({ error: "Forbidden" }, 403);
    }
    await project(id).updateMeta({ status: "active", consecutiveFailures: 0 });
    await workspace().syncProjectIndex({ id, status: "active" });
    void runProjectStep(client, id, `manual run by ${me.name}`, { force: true }).catch(() => {});
    return c.json({ ok: true });
  });

  app.post("/api/projects/:id/stop", async (c) => {
    const me = await requireMember(c);
    if (!me) return c.json({ error: "Unauthorized" }, 401);
    const id = c.req.param("id");
    markRunCancelled(id);
    await project(id).updateMeta({
      activeRunState: "idle",
      activeRunId: null,
      activeMachineId: null,
      activeMachineName: null,
      latestSummary: "Stopped by user",
    });
    await workspace().syncProjectIndex({
      id,
      activeRunState: "idle",
      activeMachineName: null,
      latestSummary: "Stopped by user",
    });
    return c.json({ ok: true });
  });

  app.post("/api/projects/:id/approvals/:approvalId", async (c) => {
    const me = await requireMember(c);
    if (!me) return c.json({ error: "Unauthorized" }, 401);
    const id = c.req.param("id");
    const approvalId = c.req.param("approvalId");
    const existing = await project(id).getDetail();
    if (!existing) return c.json({ error: "Project not found" }, 404);
    if (existing.meta.visibility === "private" && existing.meta.ownerId !== me.id) {
      return c.json({ error: "Forbidden" }, 403);
    }
    const body = (await c.req.json().catch(() => ({}))) as { answer?: string };
    const answer = (body.answer || "").trim();
    if (!answer) return c.json({ error: "Answer is required" }, 400);

    try {
      const result = await project(id).answerApproval({
        approvalId,
        answer,
        answeredBy: me.id,
        answeredByName: me.name,
      });

      const resolvedLivePerm = resolvePendingPermission(approvalId, answer);

      if (result.remainingPending === 0) {
        const pausedChoice = answer.toLowerCase().includes("pause");
        const nextStatus: ProjectStatus = pausedChoice ? "paused" : "active";
        await project(id).updateMeta({
          status: nextStatus,
          activeRunState: resolvedLivePerm ? "running" : "idle",
          latestSummary: pausedChoice ? "Paused" : `Answered: ${answer.slice(0, 60)}`,
        });
        await workspace().syncProjectIndex({
          id,
          status: nextStatus,
          activeRunState: resolvedLivePerm ? "running" : "idle",
          pendingApprovalCount: 0,
          latestSummary: pausedChoice ? "Paused" : `Answered: ${answer.slice(0, 60)}`,
        });

        if (!resolvedLivePerm && !pausedChoice) {
          void runProjectStep(client, id, `human answered: ${answer.slice(0, 80)}`, { force: true }).catch(() => {});
        }
      } else {
        await workspace().syncProjectIndex({
          id,
          pendingApprovalCount: result.remainingPending,
        });
      }
      return c.json({ ok: true, approval: result.approval });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Approval failed" }, 400);
    }
  });

  // File uploads & downloads
  app.post("/api/projects/:id/files", async (c) => {
    const me = await requireMember(c);
    if (!me) return c.json({ error: "Unauthorized" }, 401);
    const id = c.req.param("id");
    const existing = await project(id).getDetail();
    if (!existing) return c.json({ error: "Project not found" }, 404);
    if (existing.meta.visibility === "private" && existing.meta.ownerId !== me.id) {
      return c.json({ error: "Forbidden" }, 403);
    }
    const form = await c.req.formData();
    const file = form.get("file");
    if (!(file instanceof File)) return c.json({ error: "Missing file" }, 400);
    const bytes = new Uint8Array(await file.arrayBuffer());
    const saved = await saveProjectFile({
      projectId: id,
      name: file.name,
      mimeType: file.type,
      bytes,
    });
    const kind = saved.mimeType.startsWith("image/")
      ? "image"
      : saved.mimeType.startsWith("video/")
        ? "video"
        : saved.name.toLowerCase().endsWith(".md")
          ? "markdown"
          : "file";
    const event = await project(id).appendEvent({
      kind: "artifact",
      authorId: me.id,
      authorName: me.name,
      text: saved.name,
      artifact: {
        name: saved.name,
        fileId: saved.id,
        mimeType: saved.mimeType,
        size: saved.size,
        kind,
      },
    });
    return c.json({ file: saved, event }, 201);
  });

  app.get("/api/files/:fileId", async (c) => {
    const me = await requireMember(c);
    if (!me) return c.json({ error: "Unauthorized" }, 401);
    const loaded = await readProjectFile(c.req.param("fileId"));
    if (!loaded) return c.json({ error: "File not found" }, 404);
    const detail = await project(loaded.meta.projectId).getDetail();
    if (!detail) return c.json({ error: "Not found" }, 404);
    if (detail.meta.visibility === "private" && detail.meta.ownerId !== me.id) {
      return c.json({ error: "Forbidden" }, 403);
    }
    const inline =
      loaded.meta.mimeType.startsWith("image/") ||
      loaded.meta.mimeType.startsWith("video/") ||
      c.req.query("preview") === "1";
    return new Response(new Uint8Array(loaded.bytes), {
      headers: {
        "Content-Type": loaded.meta.mimeType,
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${loaded.meta.name}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  });

  // Resource pool routes (Machines & Token Accounts)
  app.get("/api/resources", async (c) => {
    const me = await requireMember(c);
    if (!me) return c.json({ error: "Unauthorized" }, 401);
    const settings = await workspace().getSettings();
    const snapshot = await resources().getSnapshot(settings.globalDailyTokenLimit);
    return c.json(snapshot);
  });

  app.post("/api/resources/machines", async (c) => {
    const me = await requireMember(c);
    if (!me) return c.json({ error: "Unauthorized" }, 401);
    if (me.role !== "owner") return c.json({ error: "Owner required." }, 403);
    const body = (await c.req.json().catch(() => ({}))) as {
      name?: string;
      maxSlots?: number;
      permissionMode?: "default" | "auto";
    };
    try {
      const created = await resources().createMachine({
        name: body.name || "",
        maxSlots: body.maxSlots,
        permissionMode: body.permissionMode,
      });
      return c.json(created, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Failed" }, 400);
    }
  });

  app.patch("/api/resources/machines/:id", async (c) => {
    const me = await requireMember(c);
    if (!me) return c.json({ error: "Unauthorized" }, 401);
    if (me.role !== "owner") return c.json({ error: "Owner required." }, 403);
    const body = (await c.req.json().catch(() => ({}))) as { name?: string };
    try {
      const updated = await resources().renameMachine({
        machineId: c.req.param("id"),
        name: body.name || "",
      });
      return c.json({ machine: updated });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Failed" }, 400);
    }
  });

  app.delete("/api/resources/machines/:id", async (c) => {
    const me = await requireMember(c);
    if (!me) return c.json({ error: "Unauthorized" }, 401);
    if (me.role !== "owner") return c.json({ error: "Owner required." }, 403);
    try {
      await resources().deleteMachine(c.req.param("id"));
      return c.json({ ok: true });
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Failed" }, 400);
    }
  });

  app.post("/api/resources/tokens", async (c) => {
    const me = await requireMember(c);
    if (!me) return c.json({ error: "Unauthorized" }, 401);
    if (me.role !== "owner") return c.json({ error: "Owner required." }, 403);
    const body = (await c.req.json().catch(() => ({}))) as {
      name?: string;
      provider?: TokenProvider;
      apiKey?: string;
      baseUrl?: string | null;
      defaultModel?: string;
      dailyTokenLimit?: number;
      priority?: number;
    };
    try {
      const account = await resources().addTokenAccount({
        name: body.name || "",
        provider: body.provider || "openai",
        apiKey: body.apiKey || "",
        baseUrl: body.baseUrl,
        defaultModel: body.defaultModel || "gpt-4.1-mini",
        dailyTokenLimit: body.dailyTokenLimit,
        priority: body.priority,
      });
      return c.json({ tokenAccount: account }, 201);
    } catch (err) {
      return c.json({ error: err instanceof Error ? err.message : "Failed" }, 400);
    }
  });

  app.patch("/api/resources/tokens/:id", async (c) => {
    const me = await requireMember(c);
    if (!me) return c.json({ error: "Unauthorized" }, 401);
    if (me.role !== "owner") return c.json({ error: "Owner required." }, 403);
    const body = (await c.req.json().catch(() => ({}))) as Partial<{
      enabled: boolean;
      dailyTokenLimit: number;
      defaultModel: string;
      priority: number;
    }>;
    await resources().updateTokenAccount({ id: c.req.param("id"), ...body });
    return c.json({ ok: true });
  });

  app.delete("/api/resources/tokens/:id", async (c) => {
    const me = await requireMember(c);
    if (!me) return c.json({ error: "Unauthorized" }, 401);
    if (me.role !== "owner") return c.json({ error: "Owner required." }, 403);
    await resources().deleteTokenAccount(c.req.param("id"));
    return c.json({ ok: true });
  });

  app.post("/api/scheduler/tick", async (c) => {
    const me = await requireMember(c);
    if (!me) return c.json({ error: "Unauthorized" }, 401);
    const started = await fleetTick(client);
    return c.json({ started });
  });

  // Static built SPA fallback (production / single-port 2c4g deployment)
  const webDist = path.resolve(process.cwd(), "dist/web");
  app.get("*", (c) => {
    if (c.req.path.startsWith("/api/")) return c.json({ error: "Not found" }, 404);
    const reqPath = c.req.path === "/" ? "index.html" : c.req.path.replace(/^\/+/, "");
    const candidate = path.resolve(webDist, reqPath);
    if (candidate.startsWith(webDist) && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      const ext = path.extname(candidate).toLowerCase();
      const mime: Record<string, string> = {
        ".html": "text/html; charset=utf-8",
        ".js": "application/javascript; charset=utf-8",
        ".css": "text/css; charset=utf-8",
        ".svg": "image/svg+xml",
        ".png": "image/png",
        ".woff2": "font/woff2",
        ".webmanifest": "application/manifest+json",
        ".json": "application/json",
      };
      return new Response(fs.readFileSync(candidate), {
        headers: { "Content-Type": mime[ext] || "application/octet-stream" },
      });
    }
    const indexHtml = path.join(webDist, "index.html");
    if (fs.existsSync(indexHtml)) {
      return new Response(fs.readFileSync(indexHtml), {
        headers: { "Content-Type": "text/html; charset=utf-8" },
      });
    }
    return c.text("Melancholy v2 API running. Start Vite dev server or run `npm run build`.", 200);
  });

  return app;
}

async function main() {
  if (!process.env.WORKSPACE_KEY) {
    console.warn("[melancholy] WORKSPACE_KEY is not set; set it in .env to sign in as owner.");
  }

  // Do not pass Melancholy's HTTP PORT into Rivet's embedded local services.
  if (!process.env.RIVET_ENDPOINT) {
    delete process.env.PORT;
  }

  // Start Rivet Actor runtime (embedded local engine in dev, or connects to RIVET_ENDPOINT in Docker)
  await registry.startAndWait();

  const endpoint = process.env.RIVET_ENDPOINT || "http://127.0.0.1:6420";
  const client = createClient<AppRegistry>(endpoint);
  const app = createApp(client);
  const requestListener = getRequestListener(app.fetch);
  const server = createServer(requestListener);

  // Outbound Machine Runner WebSocket Tunnel (/ws/runner)
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", async (req, socket, head) => {
    try {
      const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
      if (url.pathname !== "/ws/runner") {
        socket.destroy();
        return;
      }
      const auth = req.headers.authorization || "";
      const token = auth.startsWith("Bearer ") ? auth.slice(7).trim() : "";
      const machine = await client.resources.getOrCreate([SCOPE_KEY]).authenticateMachine(token);
      if (!machine) {
        socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
        socket.destroy();
        return;
      }
      wss.handleUpgrade(req, socket, head, (ws) => {
        attachMachineSocket(
          machine.id,
          ws,
          (hb) => {
            void client.resources
              .getOrCreate([SCOPE_KEY])
              .heartbeatMachine({
                machineId: machine.id,
                os: typeof hb.os === "string" ? hb.os : undefined,
                agents: Array.isArray(hb.agents) ? (hb.agents as CodingAgentName[]) : undefined,
                maxSlots: typeof hb.maxSlots === "number" ? hb.maxSlots : undefined,
                permissionMode:
                  hb.permissionMode === "auto" || hb.permissionMode === "default"
                    ? hb.permissionMode
                    : undefined,
              })
              .then(() => fleetTick(client, SCOPE_KEY))
              .catch(() => {});
          },
          () => {
            void client.resources
              .getOrCreate([SCOPE_KEY])
              .markMachineOffline(machine.id)
              .catch(() => {});
          },
        );
      });
    } catch {
      socket.destroy();
    }
  });

  // Periodic Auto-Drive Fleet Scheduler tick (every 15s)
  const tickTimer = setInterval(() => {
    void fleetTick(client, SCOPE_KEY).catch(() => {});
  }, 15_000);

  const safeEndpoint = endpoint.replace(/:\/\/[^/@]+@/, "://***@");
  server.listen(PORT, "0.0.0.0", () => {
    console.log(`[melancholy v2] listening on http://0.0.0.0:${PORT} (rivet: ${safeEndpoint})`);
  });

  const shutdown = async () => {
    clearInterval(tickTimer);
    wss.close();
    server.close();
    await registry.shutdown();
    process.exit(0);
  };
  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());
}

const isEntry =
  process.argv[1] &&
  (process.argv[1].endsWith("server/index.ts") || process.argv[1].endsWith("server/index.js"));
if (isEntry) {
  void main();
}
