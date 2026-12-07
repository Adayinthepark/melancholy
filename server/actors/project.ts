import crypto from "node:crypto";
import { actor, UserError } from "rivetkit";
import { db } from "rivetkit/db";
import { liveBus } from "../runtime/events.js";
import type {
  ActivityPayload,
  ApprovalPayload,
  ArtifactPayload,
  AutoDriveMode,
  CodingAgentName,
  ExecutionKind,
  ProjectDetailSnapshot,
  ProjectMeta,
  ProjectStatus,
  RunState,
  TimelineEvent,
  TimelineEventKind,
  Visibility,
} from "../../shared/types.js";

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

interface MetaRow extends Record<string, unknown> {
  id: string;
  title: string;
  brief: string;
  repo_url: string | null;
  branch: string | null;
  status: string;
  auto_drive: string;
  execution_kind: string;
  preferred_agent: string | null;
  daily_token_limit: number;
  tokens_used_today: number;
  usage_day: string;
  latest_summary: string;
  next_step: string;
  active_run_state: string;
  active_run_id: string | null;
  active_machine_id: string | null;
  active_machine_name: string | null;
  session_id: string | null;
  worktree_path: string | null;
  consecutive_failures: number;
  last_run_at: number | null;
  visibility: string;
  owner_id: string;
  created_at: number;
  updated_at: number;
}

interface EventRow extends Record<string, unknown> {
  id: string;
  run_id: string | null;
  event_index: number;
  kind: string;
  author_id: string | null;
  author_name: string;
  text: string;
  payload_json: string | null;
  created_at: number;
}

function rowToMeta(row: MetaRow): ProjectMeta {
  const day = todayKey();
  return {
    id: row.id,
    title: row.title,
    brief: row.brief || "",
    repoUrl: row.repo_url || null,
    branch: row.branch || null,
    status: row.status as ProjectStatus,
    autoDrive: row.auto_drive as AutoDriveMode,
    executionKind: row.execution_kind as ExecutionKind,
    preferredAgent: (row.preferred_agent || null) as CodingAgentName | null,
    dailyTokenLimit: Number(row.daily_token_limit || 250_000),
    tokensUsedToday: row.usage_day === day ? Number(row.tokens_used_today || 0) : 0,
    latestSummary: row.latest_summary || "",
    nextStep: row.next_step || "",
    activeRunState: row.active_run_state as RunState,
    activeRunId: row.active_run_id || null,
    activeMachineId: row.active_machine_id || null,
    activeMachineName: row.active_machine_name || null,
    sessionId: row.session_id || null,
    worktreePath: row.worktree_path || null,
    consecutiveFailures: Number(row.consecutive_failures || 0),
    lastRunAt: row.last_run_at ? Number(row.last_run_at) : null,
    visibility: row.visibility as Visibility,
    ownerId: row.owner_id,
    createdAt: Number(row.created_at),
    updatedAt: Number(row.updated_at),
  };
}

function rowToEvent(row: EventRow): TimelineEvent {
  let payload: Record<string, unknown> = {};
  if (row.payload_json) {
    try {
      payload = JSON.parse(row.payload_json) as Record<string, unknown>;
    } catch {
      payload = {};
    }
  }
  return {
    id: row.id,
    runId: row.run_id || null,
    eventIndex: Number(row.event_index || 0),
    kind: row.kind as TimelineEventKind,
    authorId: row.author_id || null,
    authorName: row.author_name,
    text: row.text || "",
    activity: payload.activity as ActivityPayload | undefined,
    artifact: payload.artifact as ArtifactPayload | undefined,
    approval: payload.approval as ApprovalPayload | undefined,
    createdAt: Number(row.created_at),
  };
}

export const projectActor = actor({
  db: db({
    onMigrate: async (sql) => {
      await sql.execute(`
        CREATE TABLE IF NOT EXISTS meta (
          singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
          id TEXT NOT NULL,
          title TEXT NOT NULL,
          brief TEXT NOT NULL DEFAULT '',
          repo_url TEXT,
          branch TEXT,
          status TEXT NOT NULL DEFAULT 'active',
          auto_drive TEXT NOT NULL DEFAULT 'inherit',
          execution_kind TEXT NOT NULL DEFAULT 'auto',
          preferred_agent TEXT,
          daily_token_limit INTEGER NOT NULL DEFAULT 250000,
          tokens_used_today INTEGER NOT NULL DEFAULT 0,
          usage_day TEXT NOT NULL DEFAULT '',
          latest_summary TEXT NOT NULL DEFAULT '',
          next_step TEXT NOT NULL DEFAULT '',
          active_run_state TEXT NOT NULL DEFAULT 'idle',
          active_run_id TEXT,
          active_machine_id TEXT,
          active_machine_name TEXT,
          session_id TEXT,
          worktree_path TEXT,
          consecutive_failures INTEGER NOT NULL DEFAULT 0,
          last_run_at INTEGER,
          visibility TEXT NOT NULL DEFAULT 'org',
          owner_id TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          updated_at INTEGER NOT NULL
        )
      `);

      await sql.execute(`
        CREATE TABLE IF NOT EXISTS events (
          id TEXT PRIMARY KEY,
          run_id TEXT,
          event_index INTEGER NOT NULL DEFAULT 0,
          kind TEXT NOT NULL,
          author_id TEXT,
          author_name TEXT NOT NULL,
          text TEXT NOT NULL DEFAULT '',
          payload_json TEXT,
          created_at INTEGER NOT NULL
        )
      `);

      await sql.execute(`
        CREATE UNIQUE INDEX IF NOT EXISTS idx_events_run_dedup
        ON events(run_id, event_index)
        WHERE run_id IS NOT NULL
      `);
    },
  }),

  actions: {
    init: async (
      c,
      input: {
        id: string;
        title: string;
        status: ProjectStatus;
        autoDrive: AutoDriveMode;
        executionKind: ExecutionKind;
        preferredAgent: CodingAgentName | null;
        repoUrl: string | null;
        latestSummary: string;
        visibility: Visibility;
        ownerId: string;
        createdAt: number;
      },
    ): Promise<ProjectMeta> => {
      await c.db.execute(
        `INSERT OR IGNORE INTO meta (
          singleton, id, title, brief, repo_url, status, auto_drive, execution_kind,
          preferred_agent, latest_summary, usage_day, visibility, owner_id, created_at, updated_at
        ) VALUES (1, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        input.id,
        input.title,
        input.repoUrl,
        input.status,
        input.autoDrive,
        input.executionKind,
        input.preferredAgent,
        input.latestSummary,
        todayKey(),
        input.visibility,
        input.ownerId,
        input.createdAt,
        input.createdAt,
      );
      const [row] = await c.db.execute<MetaRow>("SELECT * FROM meta WHERE singleton = 1");
      return rowToMeta(row);
    },

    getDetail: async (c): Promise<ProjectDetailSnapshot | null> => {
      const [metaRow] = await c.db.execute<MetaRow>("SELECT * FROM meta WHERE singleton = 1");
      if (!metaRow) return null;
      const eventRows = await c.db.execute<EventRow>(
        "SELECT * FROM events ORDER BY created_at ASC, event_index ASC",
      );
      return {
        meta: rowToMeta(metaRow),
        events: eventRows.map(rowToEvent),
      };
    },

    updateMeta: async (
      c,
      patch: {
        title?: string;
        brief?: string;
        repoUrl?: string | null;
        branch?: string | null;
        status?: ProjectStatus;
        autoDrive?: AutoDriveMode;
        executionKind?: ExecutionKind;
        preferredAgent?: CodingAgentName | null;
        dailyTokenLimit?: number;
        latestSummary?: string;
        nextStep?: string;
        activeRunState?: RunState;
        activeRunId?: string | null;
        activeMachineId?: string | null;
        activeMachineName?: string | null;
        sessionId?: string | null;
        worktreePath?: string | null;
        consecutiveFailures?: number;
        lastRunAt?: number | null;
        addTokens?: number;
        visibility?: Visibility;
      },
    ): Promise<ProjectMeta> => {
      const [existing] = await c.db.execute<MetaRow>("SELECT * FROM meta WHERE singleton = 1");
      if (!existing) throw new UserError("Project not initialized.");
      const day = todayKey();
      const baseTokens = existing.usage_day === day ? Number(existing.tokens_used_today || 0) : 0;
      const nextTokens = baseTokens + Math.max(0, Number(patch.addTokens || 0));
      const now = Date.now();

      await c.db.execute(
        `UPDATE meta SET
          title = ?,
          brief = ?,
          repo_url = ?,
          branch = ?,
          status = ?,
          auto_drive = ?,
          execution_kind = ?,
          preferred_agent = ?,
          daily_token_limit = ?,
          tokens_used_today = ?,
          usage_day = ?,
          latest_summary = ?,
          next_step = ?,
          active_run_state = ?,
          active_run_id = ?,
          active_machine_id = ?,
          active_machine_name = ?,
          session_id = ?,
          worktree_path = ?,
          consecutive_failures = ?,
          last_run_at = ?,
          visibility = ?,
          updated_at = ?
        WHERE singleton = 1`,
        patch.title !== undefined ? patch.title.trim() || existing.title : existing.title,
        patch.brief !== undefined ? patch.brief : existing.brief,
        patch.repoUrl !== undefined ? patch.repoUrl : existing.repo_url,
        patch.branch !== undefined ? patch.branch : existing.branch,
        patch.status ?? existing.status,
        patch.autoDrive ?? existing.auto_drive,
        patch.executionKind ?? existing.execution_kind,
        patch.preferredAgent !== undefined ? patch.preferredAgent : existing.preferred_agent,
        patch.dailyTokenLimit !== undefined
          ? Math.max(10_000, Math.floor(patch.dailyTokenLimit))
          : existing.daily_token_limit,
        nextTokens,
        day,
        patch.latestSummary !== undefined ? patch.latestSummary : existing.latest_summary,
        patch.nextStep !== undefined ? patch.nextStep : existing.next_step,
        patch.activeRunState ?? existing.active_run_state,
        patch.activeRunId !== undefined ? patch.activeRunId : existing.active_run_id,
        patch.activeMachineId !== undefined ? patch.activeMachineId : existing.active_machine_id,
        patch.activeMachineName !== undefined ? patch.activeMachineName : existing.active_machine_name,
        patch.sessionId !== undefined ? patch.sessionId : existing.session_id,
        patch.worktreePath !== undefined ? patch.worktreePath : existing.worktree_path,
        patch.consecutiveFailures !== undefined
          ? patch.consecutiveFailures
          : existing.consecutive_failures,
        patch.lastRunAt !== undefined ? patch.lastRunAt : existing.last_run_at,
        patch.visibility ?? existing.visibility,
        now,
      );

      const [updated] = await c.db.execute<MetaRow>("SELECT * FROM meta WHERE singleton = 1");
      const meta = rowToMeta(updated);
      c.broadcast("projectChanged", { projectId: meta.id, reason: "meta" });
      liveBus.emitUpdate({ topic: "project", projectId: meta.id, reason: "meta" });
      return meta;
    },

    appendEvent: async (
      c,
      input: {
        id?: string;
        runId?: string | null;
        eventIndex?: number;
        kind: TimelineEventKind;
        authorId?: string | null;
        authorName: string;
        text?: string;
        activity?: ActivityPayload;
        artifact?: ArtifactPayload;
        approval?: ApprovalPayload;
      },
    ): Promise<TimelineEvent> => {
      const [metaRow] = await c.db.execute<MetaRow>("SELECT id FROM meta WHERE singleton = 1");
      const projectId = metaRow?.id || "";
      const id = input.id || crypto.randomUUID();
      const now = Date.now();
      const payloadJson =
        input.activity || input.artifact || input.approval
          ? JSON.stringify({
              activity: input.activity,
              artifact: input.artifact,
              approval: input.approval,
            })
          : null;

      if (input.runId !== undefined && input.runId !== null) {
        // Idempotent upsert keyed on (run_id, event_index) so replays never duplicate
        const existing = await c.db.execute<EventRow>(
          "SELECT * FROM events WHERE run_id = ? AND event_index = ?",
          input.runId,
          input.eventIndex ?? 0,
        );
        if (existing.length) {
          await c.db.execute(
            "UPDATE events SET text = ?, payload_json = ? WHERE id = ?",
            input.text ?? existing[0].text,
            payloadJson ?? existing[0].payload_json,
            existing[0].id,
          );
          const [updated] = await c.db.execute<EventRow>(
            "SELECT * FROM events WHERE id = ?",
            existing[0].id,
          );
          c.broadcast("projectChanged", { projectId, reason: "event" });
          liveBus.emitUpdate({ topic: "project", projectId, reason: "event" });
          return rowToEvent(updated);
        }
      }

      await c.db.execute(
        `INSERT INTO events (id, run_id, event_index, kind, author_id, author_name, text, payload_json, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        id,
        input.runId ?? null,
        input.eventIndex ?? 0,
        input.kind,
        input.authorId ?? null,
        input.authorName,
        input.text || "",
        payloadJson,
        now,
      );
      await c.db.execute("UPDATE meta SET updated_at = ? WHERE singleton = 1", now);

      const [inserted] = await c.db.execute<EventRow>("SELECT * FROM events WHERE id = ?", id);
      c.broadcast("projectChanged", { projectId, reason: "event" });
      liveBus.emitUpdate({ topic: "project", projectId, reason: "event" });
      return rowToEvent(inserted);
    },

    answerApproval: async (
      c,
      input: { approvalId: string; answer: string; answeredBy: string; answeredByName: string },
    ): Promise<{ approval: ApprovalPayload; remainingPending: number }> => {
      const rows = await c.db.execute<EventRow>(
        "SELECT * FROM events WHERE kind = 'approval' ORDER BY created_at DESC",
      );
      let matched: { row: EventRow; approval: ApprovalPayload } | null = null;
      let remaining = 0;

      for (const row of rows) {
        if (!row.payload_json) continue;
        const parsed = JSON.parse(row.payload_json) as { approval?: ApprovalPayload };
        if (!parsed.approval) continue;
        if (parsed.approval.approvalId === input.approvalId) {
          if (parsed.approval.state !== "pending") {
            throw new UserError("Approval has already been resolved.");
          }
          matched = { row, approval: parsed.approval };
        } else if (parsed.approval.state === "pending") {
          remaining++;
        }
      }
      if (!matched) throw new UserError("Approval not found.");

      const resolved: ApprovalPayload = {
        ...matched.approval,
        state: "answered",
        answer: input.answer.trim(),
        answeredBy: input.answeredByName,
        answeredAt: Date.now(),
      };
      await c.db.execute(
        "UPDATE events SET payload_json = ? WHERE id = ?",
        JSON.stringify({ approval: resolved }),
        matched.row.id,
      );

      const [metaRow] = await c.db.execute<MetaRow>("SELECT id FROM meta WHERE singleton = 1");
      const projectId = metaRow?.id || "";
      c.broadcast("projectChanged", { projectId, reason: "approval_answered" });
      liveBus.emitUpdate({ topic: "project", projectId, reason: "approval_answered" });
      return { approval: resolved, remainingPending: remaining };
    },

    countPendingApprovals: async (c): Promise<number> => {
      const rows = await c.db.execute<EventRow>("SELECT payload_json FROM events WHERE kind = 'approval'");
      let count = 0;
      for (const r of rows) {
        if (!r.payload_json) continue;
        try {
          const parsed = JSON.parse(r.payload_json) as { approval?: ApprovalPayload };
          if (parsed.approval?.state === "pending") count++;
        } catch {
          /* ignore */
        }
      }
      return count;
    },
  },
});
