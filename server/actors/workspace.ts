import crypto from "node:crypto";
import { actor, UserError } from "rivetkit";
import { db } from "rivetkit/db";
import { hashPassword, verifyPassword, verifyWorkspaceKey } from "../lib/auth.js";
import { randomToken, sha256Hex } from "../lib/crypto.js";
import { sendWebPush, type StoredPushSubscription } from "../lib/push.js";
import { liveBus } from "../runtime/events.js";
import type {
  AutoDriveMode,
  CodingAgentName,
  ExecutionKind,
  Invite,
  Member,
  ProjectStatus,
  ProjectSummary,
  RunState,
  Visibility,
  WorkspaceAutoDrive,
  WorkspaceSettings,
} from "../../shared/types.js";

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

interface ProjectRow extends Record<string, unknown> {
  id: string;
  title: string;
  rank: number;
  status: string;
  auto_drive: string;
  execution_kind: string;
  preferred_agent: string | null;
  repo_url: string | null;
  latest_summary: string;
  next_step: string;
  active_run_state: string;
  active_machine_name: string | null;
  pending_approval_count: number;
  daily_token_limit: number;
  tokens_used_today: number;
  usage_day: string;
  visibility: string;
  owner_id: string;
  created_at: number;
  updated_at: number;
}

function toSummary(row: ProjectRow): ProjectSummary {
  const day = todayKey();
  return {
    id: row.id,
    title: row.title,
    rank: row.rank,
    status: row.status as ProjectStatus,
    autoDrive: row.auto_drive as AutoDriveMode,
    executionKind: row.execution_kind as ExecutionKind,
    preferredAgent: (row.preferred_agent || null) as CodingAgentName | null,
    repoUrl: row.repo_url || null,
    latestSummary: row.latest_summary || "",
    nextStep: row.next_step || "",
    activeRunState: row.active_run_state as RunState,
    activeMachineName: row.active_machine_name || null,
    pendingApprovalCount: Number(row.pending_approval_count || 0),
    dailyTokenLimit: Number(row.daily_token_limit || 0),
    tokensUsedToday: row.usage_day === day ? Number(row.tokens_used_today || 0) : 0,
    visibility: row.visibility as Visibility,
    ownerId: row.owner_id,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

export const workspaceActor = actor({
  db: db({
    onMigrate: async (sql) => {
      await sql.execute(`
        CREATE TABLE IF NOT EXISTS settings (
          id INTEGER PRIMARY KEY CHECK (id = 1),
          name TEXT NOT NULL DEFAULT 'melancholy',
          default_auto_drive TEXT NOT NULL DEFAULT 'aggressive',
          step_cooldown_sec INTEGER NOT NULL DEFAULT 300,
          max_consecutive_failures INTEGER NOT NULL DEFAULT 2,
          global_daily_token_limit INTEGER NOT NULL DEFAULT 2000000
        )
      `);
      await sql.execute(`INSERT OR IGNORE INTO settings (id) VALUES (1)`);

      await sql.execute(`
        CREATE TABLE IF NOT EXISTS members (
          id TEXT PRIMARY KEY,
          username TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          password_hash TEXT,
          role TEXT NOT NULL DEFAULT 'member',
          active INTEGER NOT NULL DEFAULT 1,
          created_at INTEGER NOT NULL
        )
      `);

      await sql.execute(`
        CREATE TABLE IF NOT EXISTS sessions (
          token_hash TEXT PRIMARY KEY,
          member_id TEXT NOT NULL,
          expires_at INTEGER NOT NULL,
          created_at INTEGER NOT NULL
        )
      `);

      await sql.execute(`
        CREATE TABLE IF NOT EXISTS invites (
          id TEXT PRIMARY KEY,
          code TEXT NOT NULL UNIQUE,
          role TEXT NOT NULL DEFAULT 'member',
          created_by TEXT NOT NULL,
          expires_at INTEGER NOT NULL,
          used_by TEXT,
          used_at INTEGER
        )
      `);

      await sql.execute(`
        CREATE TABLE IF NOT EXISTS projects (
          id TEXT PRIMARY KEY,
          title TEXT NOT NULL,
          rank REAL NOT NULL,
          status TEXT NOT NULL DEFAULT 'active',
          auto_drive TEXT NOT NULL DEFAULT 'inherit',
          execution_kind TEXT NOT NULL DEFAULT 'auto',
          preferred_agent TEXT,
          repo_url TEXT,
          latest_summary TEXT NOT NULL DEFAULT '',
          next_step TEXT NOT NULL DEFAULT '',
          active_run_state TEXT NOT NULL DEFAULT 'idle',
          active_machine_name TEXT,
          pending_approval_count INTEGER NOT NULL DEFAULT 0,
          daily_token_limit INTEGER NOT NULL DEFAULT 250000,
          tokens_used_today INTEGER NOT NULL DEFAULT 0,
          usage_day TEXT NOT NULL DEFAULT '',
          visibility TEXT NOT NULL DEFAULT 'org',
          owner_id TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        )
      `);

      await sql.execute(`
        CREATE TABLE IF NOT EXISTS push_subscriptions (
          id TEXT PRIMARY KEY,
          member_id TEXT NOT NULL,
          endpoint TEXT NOT NULL UNIQUE,
          p256dh TEXT NOT NULL,
          auth TEXT NOT NULL,
          created_at INTEGER NOT NULL
        )
      `);
    },
  }),

  actions: {
    getSettings: async (c): Promise<WorkspaceSettings> => {
      const [row] = await c.db.execute<Record<string, unknown>>(
        "SELECT * FROM settings WHERE id = 1",
      );
      return {
        name: String(row?.name || "melancholy"),
        defaultAutoDrive: String(row?.default_auto_drive || "aggressive") as WorkspaceAutoDrive,
        stepCooldownSec: Number(row?.step_cooldown_sec ?? 300),
        maxConsecutiveFailures: Number(row?.max_consecutive_failures ?? 2),
        globalDailyTokenLimit: Number(row?.global_daily_token_limit ?? 2_000_000),
      };
    },

    updateSettings: async (
      c,
      input: Partial<WorkspaceSettings>,
    ): Promise<WorkspaceSettings> => {
      const current = await c.db.execute<Record<string, unknown>>(
        "SELECT * FROM settings WHERE id = 1",
      );
      const row = current[0] || {};
      const next: WorkspaceSettings = {
        name: input.name?.trim() || String(row.name || "melancholy"),
        defaultAutoDrive:
          input.defaultAutoDrive || (String(row.default_auto_drive || "aggressive") as WorkspaceAutoDrive),
        stepCooldownSec:
          typeof input.stepCooldownSec === "number"
            ? Math.max(15, Math.min(86_400, Math.floor(input.stepCooldownSec)))
            : Number(row.step_cooldown_sec ?? 300),
        maxConsecutiveFailures:
          typeof input.maxConsecutiveFailures === "number"
            ? Math.max(1, Math.min(10, Math.floor(input.maxConsecutiveFailures)))
            : Number(row.max_consecutive_failures ?? 2),
        globalDailyTokenLimit:
          typeof input.globalDailyTokenLimit === "number"
            ? Math.max(10_000, Math.floor(input.globalDailyTokenLimit))
            : Number(row.global_daily_token_limit ?? 2_000_000),
      };
      await c.db.execute(
        `UPDATE settings
         SET name = ?, default_auto_drive = ?, step_cooldown_sec = ?, max_consecutive_failures = ?, global_daily_token_limit = ?
         WHERE id = 1`,
        next.name,
        next.defaultAutoDrive,
        next.stepCooldownSec,
        next.maxConsecutiveFailures,
        next.globalDailyTokenLimit,
      );
      c.broadcast("workspaceChanged", { reason: "settings" });
      liveBus.emitUpdate({ topic: "workspace", reason: "settings" });
      return next;
    },

    loginWithWorkspaceKey: async (c, key: string): Promise<{ token: string; member: Member }> => {
      if (!verifyWorkspaceKey(key)) {
        throw new UserError("Invalid workspace key.");
      }
      let [owner] = await c.db.execute<Record<string, unknown>>(
        "SELECT * FROM members WHERE role = 'owner' ORDER BY created_at ASC LIMIT 1",
      );
      const now = Date.now();
      if (!owner) {
        const id = "owner-" + crypto.randomUUID().slice(0, 8);
        await c.db.execute(
          `INSERT INTO members (id, username, name, role, active, created_at)
           VALUES (?, 'owner', 'Owner', 'owner', 1, ?)`,
          id,
          now,
        );
        [owner] = await c.db.execute<Record<string, unknown>>(
          "SELECT * FROM members WHERE id = ?",
          id,
        );
      }
      if (!owner.active) throw new UserError("Account is deactivated.");
      const token = randomToken(32);
      await c.db.execute(
        `INSERT INTO sessions (token_hash, member_id, expires_at, created_at)
         VALUES (?, ?, ?, ?)`,
        sha256Hex(token),
        String(owner.id),
        now + 1000 * 60 * 60 * 24 * 30,
        now,
      );
      return {
        token,
        member: {
          id: String(owner.id),
          username: String(owner.username),
          name: String(owner.name),
          role: String(owner.role) as "owner" | "member",
          active: Boolean(owner.active),
          createdAt: Number(owner.created_at),
        },
      };
    },

    loginWithPassword: async (
      c,
      input: { username: string; password: string },
    ): Promise<{ token: string; member: Member }> => {
      const uname = input.username.trim().toLowerCase();
      const [row] = await c.db.execute<Record<string, unknown>>(
        "SELECT * FROM members WHERE lower(username) = ?",
        uname,
      );
      if (!row || !row.active || !row.password_hash) {
        throw new UserError("Invalid username or password.");
      }
      if (!verifyPassword(input.password, String(row.password_hash))) {
        throw new UserError("Invalid username or password.");
      }
      const now = Date.now();
      const token = randomToken(32);
      await c.db.execute(
        `INSERT INTO sessions (token_hash, member_id, expires_at, created_at)
         VALUES (?, ?, ?, ?)`,
        sha256Hex(token),
        String(row.id),
        now + 1000 * 60 * 60 * 24 * 30,
        now,
      );
      return {
        token,
        member: {
          id: String(row.id),
          username: String(row.username),
          name: String(row.name),
          role: String(row.role) as "owner" | "member",
          active: Boolean(row.active),
          createdAt: Number(row.created_at),
        },
      };
    },

    verifySession: async (c, token: string): Promise<Member | null> => {
      if (!token) return null;
      const hash = sha256Hex(token);
      const [row] = await c.db.execute<Record<string, unknown>>(
        `SELECT m.* FROM sessions s
         JOIN members m ON m.id = s.member_id
         WHERE s.token_hash = ? AND s.expires_at > ? AND m.active = 1`,
        hash,
        Date.now(),
      );
      if (!row) return null;
      return {
        id: String(row.id),
        username: String(row.username),
        name: String(row.name),
        role: String(row.role) as "owner" | "member",
        active: Boolean(row.active),
        createdAt: Number(row.created_at),
      };
    },

    logout: async (c, token: string): Promise<void> => {
      if (!token) return;
      await c.db.execute("DELETE FROM sessions WHERE token_hash = ?", sha256Hex(token));
    },

    updateProfile: async (
      c,
      input: { memberId: string; name?: string; username?: string; password?: string },
    ): Promise<Member> => {
      const [existing] = await c.db.execute<Record<string, unknown>>(
        "SELECT * FROM members WHERE id = ?",
        input.memberId,
      );
      if (!existing) throw new UserError("Member not found.");
      const nextName = input.name?.trim() || String(existing.name);
      const nextUsername = input.username?.trim().toLowerCase() || String(existing.username);
      if (!/^[a-z0-9][a-z0-9_-]{1,31}$/.test(nextUsername)) {
        throw new UserError("Username must be 2–32 lowercase letters, numbers, - or _.");
      }
      const nextHash = input.password
        ? hashPassword(input.password)
        : (existing.password_hash as string | null);
      await c.db.execute(
        "UPDATE members SET name = ?, username = ?, password_hash = ? WHERE id = ?",
        nextName,
        nextUsername,
        nextHash,
        input.memberId,
      );
      c.broadcast("workspaceChanged", { reason: "profile" });
      liveBus.emitUpdate({ topic: "workspace", reason: "profile" });
      return {
        id: String(existing.id),
        username: nextUsername,
        name: nextName,
        role: String(existing.role) as "owner" | "member",
        active: Boolean(existing.active),
        createdAt: Number(existing.created_at),
      };
    },

    listMembers: async (c): Promise<Member[]> => {
      const rows = await c.db.execute<Record<string, unknown>>(
        "SELECT * FROM members ORDER BY created_at ASC",
      );
      return rows.map((r) => ({
        id: String(r.id),
        username: String(r.username),
        name: String(r.name),
        role: String(r.role) as "owner" | "member",
        active: Boolean(r.active),
        createdAt: Number(r.created_at),
      }));
    },

    createInvite: async (c, createdBy: string): Promise<Invite> => {
      const id = crypto.randomUUID();
      const code = randomToken(12);
      const expiresAt = Date.now() + 1000 * 60 * 60 * 24 * 7;
      await c.db.execute(
        `INSERT INTO invites (id, code, role, created_by, expires_at)
         VALUES (?, ?, 'member', ?, ?)`,
        id,
        code,
        createdBy,
        expiresAt,
      );
      return { id, code, role: "member", createdBy, expiresAt, usedBy: null, usedAt: null };
    },

    listInvites: async (c): Promise<Invite[]> => {
      const rows = await c.db.execute<Record<string, unknown>>(
        "SELECT * FROM invites ORDER BY expires_at DESC LIMIT 50",
      );
      return rows.map((r) => ({
        id: String(r.id),
        code: String(r.code),
        role: String(r.role) as "owner" | "member",
        createdBy: String(r.created_by),
        expiresAt: Number(r.expires_at),
        usedBy: r.used_by ? String(r.used_by) : null,
        usedAt: r.used_at ? Number(r.used_at) : null,
      }));
    },

    redeemInvite: async (
      c,
      input: { code: string; username: string; name: string; password: string },
    ): Promise<{ token: string; member: Member }> => {
      const now = Date.now();
      const uname = input.username.trim().toLowerCase();
      if (!/^[a-z0-9][a-z0-9_-]{1,31}$/.test(uname)) {
        throw new UserError("Invalid username.");
      }
      if (input.password.length < 8) {
        throw new UserError("Password must be at least 8 characters.");
      }
      const memberId = "member-" + crypto.randomUUID().slice(0, 8);
      const token = randomToken(32);

      await c.db.transaction(async (tx) => {
        const [inv] = await tx.execute<Record<string, unknown>>(
          "SELECT * FROM invites WHERE code = ? AND used_at IS NULL AND expires_at > ?",
          input.code.trim(),
          now,
        );
        if (!inv) throw new UserError("Invitation is invalid or expired.");
        await tx.execute(
          `INSERT INTO members (id, username, name, password_hash, role, active, created_at)
           VALUES (?, ?, ?, ?, ?, 1, ?)`,
          memberId,
          uname,
          input.name.trim() || uname,
          hashPassword(input.password),
          String(inv.role || "member"),
          now,
        );
        await tx.execute(
          "UPDATE invites SET used_by = ?, used_at = ? WHERE id = ?",
          memberId,
          now,
          String(inv.id),
        );
        await tx.execute(
          `INSERT INTO sessions (token_hash, member_id, expires_at, created_at)
           VALUES (?, ?, ?, ?)`,
          sha256Hex(token),
          memberId,
          now + 1000 * 60 * 60 * 24 * 30,
          now,
        );
      });

      c.broadcast("workspaceChanged", { reason: "member_joined" });
      liveBus.emitUpdate({ topic: "workspace", reason: "member_joined" });
      return {
        token,
        member: {
          id: memberId,
          username: uname,
          name: input.name.trim() || uname,
          role: "member",
          active: true,
          createdAt: now,
        },
      };
    },

    deactivateMember: async (c, memberId: string): Promise<void> => {
      await c.db.transaction(async (tx) => {
        await tx.execute("UPDATE members SET active = 0 WHERE id = ? AND role != 'owner'", memberId);
        await tx.execute("DELETE FROM sessions WHERE member_id = ?", memberId);
        await tx.execute("DELETE FROM push_subscriptions WHERE member_id = ?", memberId);
      });
      c.broadcast("workspaceChanged", { reason: "member_deactivated" });
      liveBus.emitUpdate({ topic: "workspace", reason: "member_deactivated" });
    },

    listProjects: async (
      c,
      input: { viewerId: string; scope?: "all" | "mine" | "org" },
    ): Promise<ProjectSummary[]> => {
      const rows = await c.db.execute<ProjectRow>(
        "SELECT * FROM projects ORDER BY rank ASC, updated_at DESC",
      );
      return rows
        .filter((r) => {
          if (r.visibility === "private" && r.owner_id !== input.viewerId) return false;
          if (input.scope === "mine") return r.owner_id === input.viewerId;
          if (input.scope === "org") return r.visibility === "org";
          return true;
        })
        .map(toSummary);
    },

    listAllProjectsInternal: async (c): Promise<ProjectSummary[]> => {
      const rows = await c.db.execute<ProjectRow>(
        "SELECT * FROM projects ORDER BY rank ASC, updated_at DESC",
      );
      return rows.map(toSummary);
    },

    getProjectSummary: async (c, projectId: string): Promise<ProjectSummary | null> => {
      const [row] = await c.db.execute<ProjectRow>(
        "SELECT * FROM projects WHERE id = ?",
        projectId,
      );
      return row ? toSummary(row) : null;
    },

    createProject: async (
      c,
      input: {
        title: string;
        ownerId: string;
        visibility?: Visibility;
        repoUrl?: string | null;
        autoDrive?: AutoDriveMode;
        executionKind?: ExecutionKind;
        preferredAgent?: CodingAgentName | null;
      },
    ): Promise<ProjectSummary> => {
      const title = input.title.trim();
      if (!title) throw new UserError("Title is required.");
      const [settingsRow] = await c.db.execute<Record<string, unknown>>(
        "SELECT default_auto_drive FROM settings WHERE id = 1",
      );
      const defaultAuto = String(settingsRow?.default_auto_drive || "aggressive") as WorkspaceAutoDrive;
      const effectiveAuto = input.autoDrive && input.autoDrive !== "inherit" ? input.autoDrive : defaultAuto;
      const initialStatus: ProjectStatus = effectiveAuto === "aggressive" ? "active" : "idea";

      const [minRow] = await c.db.execute<{ min_rank: number | null }>(
        "SELECT MIN(rank) as min_rank FROM projects",
      );
      const rank = minRow?.min_rank !== null && minRow?.min_rank !== undefined ? minRow.min_rank - 100 : 1000;
      const now = Date.now();
      const id = crypto.randomUUID();
      const initialSummary =
        initialStatus === "active"
          ? "Queued for initial auto-drive pass…"
          : "Captured idea · drag into Active to start";

      await c.db.execute(
        `INSERT INTO projects (
          id, title, rank, status, auto_drive, execution_kind, preferred_agent, repo_url,
          latest_summary, next_step, active_run_state, pending_approval_count,
          daily_token_limit, tokens_used_today, usage_day, visibility, owner_id, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', 'idle', 0, 250000, 0, ?, ?, ?, ?, ?)`,
        id,
        title,
        rank,
        initialStatus,
        input.autoDrive || "inherit",
        input.executionKind || (input.repoUrl ? "machine" : "auto"),
        input.preferredAgent || null,
        input.repoUrl || null,
        initialSummary,
        todayKey(),
        input.visibility || "org",
        input.ownerId,
        now,
        now,
      );

      const [row] = await c.db.execute<ProjectRow>("SELECT * FROM projects WHERE id = ?", id);
      const summary = toSummary(row);
      c.broadcast("workspaceChanged", { reason: "project_created", projectId: id });
      liveBus.emitUpdate({ topic: "workspace", projectId: id, reason: "project_created" });
      return summary;
    },

    reorderProjects: async (
      c,
      input: { orderedIds: string[]; statusPatch?: { id: string; status: ProjectStatus } },
    ): Promise<void> => {
      const now = Date.now();
      await c.db.transaction(async (tx) => {
        for (let i = 0; i < input.orderedIds.length; i++) {
          await tx.execute(
            "UPDATE projects SET rank = ?, updated_at = ? WHERE id = ?",
            (i + 1) * 100,
            now,
            input.orderedIds[i],
          );
        }
        if (input.statusPatch) {
          await tx.execute(
            "UPDATE projects SET status = ?, updated_at = ? WHERE id = ?",
            input.statusPatch.status,
            now,
            input.statusPatch.id,
          );
        }
      });
      c.broadcast("workspaceChanged", { reason: "reordered" });
      liveBus.emitUpdate({ topic: "workspace", reason: "reordered" });
    },

    syncProjectIndex: async (
      c,
      patch: {
        id: string;
        title?: string;
        status?: ProjectStatus;
        autoDrive?: AutoDriveMode;
        executionKind?: ExecutionKind;
        preferredAgent?: CodingAgentName | null;
        repoUrl?: string | null;
        latestSummary?: string;
        nextStep?: string;
        activeRunState?: RunState;
        activeMachineName?: string | null;
        pendingApprovalCount?: number;
        dailyTokenLimit?: number;
        addTokens?: number;
        visibility?: Visibility;
      },
    ): Promise<ProjectSummary | null> => {
      const [existing] = await c.db.execute<ProjectRow>(
        "SELECT * FROM projects WHERE id = ?",
        patch.id,
      );
      if (!existing) return null;
      const day = todayKey();
      const baseTokens = existing.usage_day === day ? Number(existing.tokens_used_today || 0) : 0;
      const nextTokens = baseTokens + Math.max(0, Number(patch.addTokens || 0));
      const now = Date.now();

      await c.db.execute(
        `UPDATE projects SET
          title = ?,
          status = ?,
          auto_drive = ?,
          execution_kind = ?,
          preferred_agent = ?,
          repo_url = ?,
          latest_summary = ?,
          next_step = ?,
          active_run_state = ?,
          active_machine_name = ?,
          pending_approval_count = ?,
          daily_token_limit = ?,
          tokens_used_today = ?,
          usage_day = ?,
          visibility = ?,
          updated_at = ?
        WHERE id = ?`,
        patch.title ?? existing.title,
        patch.status ?? existing.status,
        patch.autoDrive ?? existing.auto_drive,
        patch.executionKind ?? existing.execution_kind,
        patch.preferredAgent !== undefined ? patch.preferredAgent : existing.preferred_agent,
        patch.repoUrl !== undefined ? patch.repoUrl : existing.repo_url,
        patch.latestSummary !== undefined ? patch.latestSummary : existing.latest_summary,
        patch.nextStep !== undefined ? patch.nextStep : existing.next_step,
        patch.activeRunState ?? existing.active_run_state,
        patch.activeMachineName !== undefined ? patch.activeMachineName : existing.active_machine_name,
        patch.pendingApprovalCount !== undefined
          ? patch.pendingApprovalCount
          : existing.pending_approval_count,
        patch.dailyTokenLimit !== undefined ? patch.dailyTokenLimit : existing.daily_token_limit,
        nextTokens,
        day,
        patch.visibility ?? existing.visibility,
        now,
        patch.id,
      );

      const [updated] = await c.db.execute<ProjectRow>("SELECT * FROM projects WHERE id = ?", patch.id);
      c.broadcast("workspaceChanged", { reason: "project_updated", projectId: patch.id });
      liveBus.emitUpdate({ topic: "workspace", projectId: patch.id, reason: "project_updated" });
      return updated ? toSummary(updated) : null;
    },

    deleteProject: async (c, projectId: string): Promise<void> => {
      await c.db.execute("DELETE FROM projects WHERE id = ?", projectId);
      c.broadcast("workspaceChanged", { reason: "project_deleted", projectId });
      liveBus.emitUpdate({ topic: "workspace", projectId, reason: "project_deleted" });
    },

    savePushSubscription: async (
      c,
      input: { memberId: string; endpoint: string; p256dh: string; auth: string },
    ): Promise<void> => {
      const id = crypto.randomUUID();
      await c.db.execute(
        `INSERT INTO push_subscriptions (id, member_id, endpoint, p256dh, auth, created_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(endpoint) DO UPDATE SET member_id = excluded.member_id, p256dh = excluded.p256dh, auth = excluded.auth`,
        id,
        input.memberId,
        input.endpoint,
        input.p256dh,
        input.auth,
        Date.now(),
      );
    },

    removePushSubscription: async (c, endpoint: string): Promise<void> => {
      await c.db.execute("DELETE FROM push_subscriptions WHERE endpoint = ?", endpoint);
    },

    notifyProjectAlert: async (
      c,
      input: { projectId: string; title: string; body: string; targetOwnerId?: string; visibility: Visibility },
    ): Promise<number> => {
      const rows = await c.db.execute<Record<string, unknown>>(
        "SELECT * FROM push_subscriptions",
      );
      let delivered = 0;
      for (const r of rows) {
        const sub: StoredPushSubscription = {
          id: String(r.id),
          memberId: String(r.member_id),
          endpoint: String(r.endpoint),
          p256dh: String(r.p256dh),
          auth: String(r.auth),
        };
        if (input.visibility === "private" && input.targetOwnerId && sub.memberId !== input.targetOwnerId) {
          continue;
        }
        const res = await sendWebPush(sub, {
          title: input.title,
          body: input.body,
          url: `/p/${input.projectId}`,
          tag: `project-${input.projectId}`,
        });
        if (res.gone) {
          await c.db.execute("DELETE FROM push_subscriptions WHERE id = ?", sub.id);
        } else if (res.ok) {
          delivered++;
        }
      }
      return delivered;
    },
  },
});
