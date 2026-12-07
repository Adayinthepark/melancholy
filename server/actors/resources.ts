import crypto from "node:crypto";
import { actor, UserError } from "rivetkit";
import { db } from "rivetkit/db";
import { randomToken, sealSecret, sha256Hex, unsealSecret } from "../lib/crypto.js";
import { liveBus } from "../runtime/events.js";
import { isMachineConnected } from "../runtime/tunnel.js";
import type {
  CodingAgentName,
  MachineInfo,
  ResourceSnapshot,
  TokenAccountInfo,
  TokenProvider,
} from "../../shared/types.js";

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

interface MachineRow extends Record<string, unknown> {
  id: string;
  name: string;
  token_hash: string;
  os: string;
  agents_json: string;
  max_slots: number;
  permission_mode: string;
  last_seen_at: number;
  created_at: number;
}

interface TokenRow extends Record<string, unknown> {
  id: string;
  name: string;
  provider: string;
  base_url: string | null;
  default_model: string;
  encrypted_secret: string;
  daily_token_limit: number;
  tokens_used_today: number;
  usage_day: string;
  priority: number;
  enabled: number;
  created_at: number;
}

export interface LeaseGrant {
  leaseId: string;
  projectId: string;
  kind: "lightweight" | "machine";
  machineId: string | null;
  machineName: string | null;
  permissionMode: "default" | "auto";
  agent: CodingAgentName;
  tokenAccountId: string | null;
  tokenAccount: {
    provider: string;
    baseUrl: string | null;
    defaultModel: string;
    apiKey: string;
  } | null;
}

const LEASE_TTL_MS = 12 * 60_000;
const MACHINE_STALE_MS = 90_000;

export const resourcesActor = actor({
  db: db({
    onMigrate: async (sql) => {
      await sql.execute(`
        CREATE TABLE IF NOT EXISTS machines (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          token_hash TEXT NOT NULL UNIQUE,
          os TEXT NOT NULL DEFAULT 'unknown',
          agents_json TEXT NOT NULL DEFAULT '["claude","codex"]',
          max_slots INTEGER NOT NULL DEFAULT 2,
          permission_mode TEXT NOT NULL DEFAULT 'default',
          last_seen_at INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL
        )
      `);

      await sql.execute(`
        CREATE TABLE IF NOT EXISTS token_accounts (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          provider TEXT NOT NULL,
          base_url TEXT,
          default_model TEXT NOT NULL,
          encrypted_secret TEXT NOT NULL,
          daily_token_limit INTEGER NOT NULL DEFAULT 1000000,
          tokens_used_today INTEGER NOT NULL DEFAULT 0,
          usage_day TEXT NOT NULL DEFAULT '',
          priority INTEGER NOT NULL DEFAULT 100,
          enabled INTEGER NOT NULL DEFAULT 1,
          created_at INTEGER NOT NULL
        )
      `);

      await sql.execute(`
        CREATE TABLE IF NOT EXISTS leases (
          id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL UNIQUE,
          kind TEXT NOT NULL,
          machine_id TEXT,
          token_account_id TEXT,
          started_at INTEGER NOT NULL,
          expires_at INTEGER NOT NULL
        )
      `);

      await sql.execute(`
        CREATE TABLE IF NOT EXISTS usage_ledger (
          run_id TEXT PRIMARY KEY,
          project_id TEXT NOT NULL,
          token_account_id TEXT,
          machine_id TEXT,
          tokens INTEGER NOT NULL,
          usage_day TEXT NOT NULL,
          created_at INTEGER NOT NULL
        )
      `);
    },
  }),

  actions: {
    getSnapshot: async (c, globalDailyLimit = 2_000_000): Promise<ResourceSnapshot> => {
      const now = Date.now();
      const day = todayKey();
      await c.db.execute("DELETE FROM leases WHERE expires_at < ?", now);

      const machineRows = await c.db.execute<MachineRow>(
        "SELECT * FROM machines ORDER BY created_at ASC",
      );
      const leaseRows = await c.db.execute<{ machine_id: string | null }>(
        "SELECT machine_id FROM leases",
      );
      const slotCounts = new Map<string, number>();
      for (const l of leaseRows) {
        if (l.machine_id) {
          slotCounts.set(l.machine_id, (slotCounts.get(l.machine_id) || 0) + 1);
        }
      }

      const machines: MachineInfo[] = machineRows.map((m) => {
        const online = isMachineConnected(m.id) || now - Number(m.last_seen_at) < MACHINE_STALE_MS;
        let agents: CodingAgentName[] = [];
        try {
          agents = JSON.parse(m.agents_json) as CodingAgentName[];
        } catch {
          agents = [];
        }
        return {
          id: m.id,
          name: m.name,
          os: m.os,
          agents,
          maxSlots: Number(m.max_slots || 1),
          activeSlots: slotCounts.get(m.id) || 0,
          status: online ? "online" : "offline",
          permissionMode: m.permission_mode === "auto" ? "auto" : "default",
          lastSeenAt: Number(m.last_seen_at),
          createdAt: Number(m.created_at),
        };
      });

      const tokenRows = await c.db.execute<TokenRow>(
        "SELECT * FROM token_accounts ORDER BY priority ASC, created_at ASC",
      );
      const tokenAccounts: TokenAccountInfo[] = tokenRows.map((t) => ({
        id: t.id,
        name: t.name,
        provider: t.provider as TokenProvider,
        baseUrl: t.base_url || null,
        defaultModel: t.default_model,
        dailyTokenLimit: Number(t.daily_token_limit || 0),
        tokensUsedToday: t.usage_day === day ? Number(t.tokens_used_today || 0) : 0,
        priority: Number(t.priority || 100),
        enabled: Boolean(t.enabled),
        createdAt: Number(t.created_at),
      }));

      const onlineMachines = machines.filter((m) => m.status === "online");
      const totalSlots = onlineMachines.reduce((acc, m) => acc + m.maxSlots, 0);
      const usedSlots = onlineMachines.reduce((acc, m) => acc + m.activeSlots, 0);
      const totalDailyTokens =
        tokenAccounts.filter((t) => t.enabled).reduce((acc, t) => acc + t.dailyTokenLimit, 0) ||
        globalDailyLimit;
      const usedDailyTokens = tokenAccounts.reduce((acc, t) => acc + t.tokensUsedToday, 0);
      const budgetPercent =
        totalDailyTokens > 0 ? Math.min(100, Math.round((usedDailyTokens / totalDailyTokens) * 100)) : 0;

      return {
        machines,
        tokenAccounts,
        totalSlots,
        usedSlots,
        onlineMachines: onlineMachines.length,
        totalDailyTokens,
        usedDailyTokens,
        budgetPercent,
      };
    },

    createMachine: async (
      c,
      input: { name: string; maxSlots?: number; permissionMode?: "default" | "auto" },
    ): Promise<{ machine: MachineInfo; token: string }> => {
      const name = input.name.trim();
      if (!name) throw new UserError("Machine name is required.");
      const id = "m-" + crypto.randomUUID().slice(0, 8);
      const token = "mlr_" + randomToken(24);
      const maxSlots = Math.max(1, Math.min(16, Math.floor(input.maxSlots ?? 2)));
      const perm = input.permissionMode === "auto" ? "auto" : "default";
      const now = Date.now();
      await c.db.execute(
        `INSERT INTO machines (id, name, token_hash, os, agents_json, max_slots, permission_mode, last_seen_at, created_at)
         VALUES (?, ?, ?, 'pending', '[]', ?, ?, 0, ?)`,
        id,
        name,
        sha256Hex(token),
        maxSlots,
        perm,
        now,
      );
      c.broadcast("resourcesChanged", { reason: "machine_created" });
      liveBus.emitUpdate({ topic: "resources", reason: "machine_created" });
      return {
        token,
        machine: {
          id,
          name,
          os: "pending",
          agents: [],
          maxSlots,
          activeSlots: 0,
          status: "offline",
          permissionMode: perm,
          lastSeenAt: 0,
          createdAt: now,
        },
      };
    },

    authenticateMachine: async (c, token: string): Promise<{ id: string; name: string } | null> => {
      if (!token) return null;
      const [row] = await c.db.execute<MachineRow>(
        "SELECT id, name FROM machines WHERE token_hash = ?",
        sha256Hex(token.trim()),
      );
      return row ? { id: row.id, name: row.name } : null;
    },

    heartbeatMachine: async (
      c,
      input: {
        machineId: string;
        os?: string;
        agents?: CodingAgentName[];
        maxSlots?: number;
        permissionMode?: "default" | "auto";
      },
    ): Promise<void> => {
      const [row] = await c.db.execute<MachineRow>(
        "SELECT * FROM machines WHERE id = ?",
        input.machineId,
      );
      if (!row) return;
      const agentsJson = input.agents ? JSON.stringify(input.agents) : row.agents_json;
      const maxSlots =
        typeof input.maxSlots === "number"
          ? Math.max(1, Math.min(16, Math.floor(input.maxSlots)))
          : Number(row.max_slots);
      const perm =
        input.permissionMode === "auto" || input.permissionMode === "default"
          ? input.permissionMode
          : row.permission_mode;
      await c.db.execute(
        `UPDATE machines SET os = ?, agents_json = ?, max_slots = ?, permission_mode = ?, last_seen_at = ?
         WHERE id = ?`,
        input.os || row.os,
        agentsJson,
        maxSlots,
        perm,
        Date.now(),
        input.machineId,
      );
      c.broadcast("resourcesChanged", { reason: "machine_heartbeat" });
      liveBus.emitUpdate({ topic: "resources", reason: "machine_heartbeat" });
    },

    markMachineOffline: async (c, machineId: string): Promise<void> => {
      await c.db.execute("UPDATE machines SET last_seen_at = 0 WHERE id = ?", machineId);
      await c.db.execute("DELETE FROM leases WHERE machine_id = ?", machineId);
      c.broadcast("resourcesChanged", { reason: "machine_offline" });
      liveBus.emitUpdate({ topic: "resources", reason: "machine_offline" });
    },

    deleteMachine: async (c, machineId: string): Promise<void> => {
      await c.db.execute("DELETE FROM machines WHERE id = ?", machineId);
      await c.db.execute("DELETE FROM leases WHERE machine_id = ?", machineId);
      c.broadcast("resourcesChanged", { reason: "machine_deleted" });
      liveBus.emitUpdate({ topic: "resources", reason: "machine_deleted" });
    },

    addTokenAccount: async (
      c,
      input: {
        name: string;
        provider: TokenProvider;
        apiKey: string;
        baseUrl?: string | null;
        defaultModel: string;
        dailyTokenLimit?: number;
        priority?: number;
      },
    ): Promise<TokenAccountInfo> => {
      const name = input.name.trim();
      const apiKey = input.apiKey.trim();
      const defaultModel = input.defaultModel.trim();
      if (!name || !apiKey || !defaultModel) {
        throw new UserError("Name, API key, and default model are required.");
      }
      const id = "tok-" + crypto.randomUUID().slice(0, 8);
      const now = Date.now();
      const dailyLimit = Math.max(10_000, Math.floor(input.dailyTokenLimit ?? 1_000_000));
      const priority = Math.floor(input.priority ?? 100);
      const sealed = sealSecret(apiKey, id);

      await c.db.execute(
        `INSERT INTO token_accounts (
          id, name, provider, base_url, default_model, encrypted_secret,
          daily_token_limit, tokens_used_today, usage_day, priority, enabled, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, 1, ?)`,
        id,
        name,
        input.provider,
        input.baseUrl?.trim() || null,
        defaultModel,
        sealed,
        dailyLimit,
        todayKey(),
        priority,
        now,
      );
      c.broadcast("resourcesChanged", { reason: "token_added" });
      liveBus.emitUpdate({ topic: "resources", reason: "token_added" });
      return {
        id,
        name,
        provider: input.provider,
        baseUrl: input.baseUrl?.trim() || null,
        defaultModel,
        dailyTokenLimit: dailyLimit,
        tokensUsedToday: 0,
        priority,
        enabled: true,
        createdAt: now,
      };
    },

    updateTokenAccount: async (
      c,
      input: { id: string; enabled?: boolean; dailyTokenLimit?: number; defaultModel?: string; priority?: number },
    ): Promise<void> => {
      const [row] = await c.db.execute<TokenRow>("SELECT * FROM token_accounts WHERE id = ?", input.id);
      if (!row) throw new UserError("Token account not found.");
      await c.db.execute(
        `UPDATE token_accounts SET enabled = ?, daily_token_limit = ?, default_model = ?, priority = ?
         WHERE id = ?`,
        input.enabled !== undefined ? (input.enabled ? 1 : 0) : row.enabled,
        input.dailyTokenLimit !== undefined ? Math.max(10_000, Math.floor(input.dailyTokenLimit)) : row.daily_token_limit,
        input.defaultModel?.trim() || row.default_model,
        input.priority !== undefined ? Math.floor(input.priority) : row.priority,
        input.id,
      );
      c.broadcast("resourcesChanged", { reason: "token_updated" });
      liveBus.emitUpdate({ topic: "resources", reason: "token_updated" });
    },

    deleteTokenAccount: async (c, id: string): Promise<void> => {
      await c.db.execute("DELETE FROM token_accounts WHERE id = ?", id);
      c.broadcast("resourcesChanged", { reason: "token_deleted" });
      liveBus.emitUpdate({ topic: "resources", reason: "token_deleted" });
    },

    acquireLease: async (
      c,
      input: {
        projectId: string;
        executionKind: "auto" | "lightweight" | "machine";
        hasRepo: boolean;
        preferredAgent?: CodingAgentName | null;
        globalDailyTokenLimit: number;
      },
    ): Promise<LeaseGrant | null> => {
      const now = Date.now();
      const day = todayKey();
      await c.db.execute("DELETE FROM leases WHERE expires_at < ?", now);

      const [existingLease] = await c.db.execute<{ id: string }>(
        "SELECT id FROM leases WHERE project_id = ?",
        input.projectId,
      );
      if (existingLease) return null;

      // Check global daily token cap
      const tokenRows = await c.db.execute<TokenRow>(
        "SELECT * FROM token_accounts ORDER BY priority ASC, created_at ASC",
      );
      const usedGlobally = tokenRows.reduce(
        (acc, t) => acc + (t.usage_day === day ? Number(t.tokens_used_today || 0) : 0),
        0,
      );
      if (usedGlobally >= input.globalDailyTokenLimit) {
        return null;
      }

      // Select first enabled token account with remaining daily budget
      const availableToken = tokenRows.find((t) => {
        if (!t.enabled) return false;
        const used = t.usage_day === day ? Number(t.tokens_used_today || 0) : 0;
        return used < Number(t.daily_token_limit || 0);
      });

      let unsealedToken: LeaseGrant["tokenAccount"] = null;
      if (availableToken) {
        try {
          unsealedToken = {
            provider: availableToken.provider,
            baseUrl: availableToken.base_url || null,
            defaultModel: availableToken.default_model,
            apiKey: unsealSecret(availableToken.encrypted_secret, availableToken.id),
          };
        } catch {
          unsealedToken = null;
        }
      }

      const wantsMachine =
        input.executionKind === "machine" ||
        (input.executionKind === "auto" && input.hasRepo);

      if (wantsMachine) {
        const machines = await c.db.execute<MachineRow>(
          "SELECT * FROM machines ORDER BY created_at ASC",
        );
        const leases = await c.db.execute<{ machine_id: string | null }>(
          "SELECT machine_id FROM leases",
        );
        const usedByMachine = new Map<string, number>();
        for (const l of leases) {
          if (l.machine_id) usedByMachine.set(l.machine_id, (usedByMachine.get(l.machine_id) || 0) + 1);
        }

        const candidate = machines.find((m) => {
          const online = isMachineConnected(m.id);
          if (!online) return false;
          const used = usedByMachine.get(m.id) || 0;
          if (used >= Number(m.max_slots || 1)) return false;
          if (!input.preferredAgent) return true;
          try {
            const agents = JSON.parse(m.agents_json) as string[];
            return agents.length === 0 || agents.includes(input.preferredAgent);
          } catch {
            return true;
          }
        });

        if (candidate) {
          let agents: CodingAgentName[] = ["claude"];
          try {
            const parsed = JSON.parse(candidate.agents_json) as CodingAgentName[];
            if (parsed.length) agents = parsed;
          } catch {
            /* fallback */
          }
          const chosenAgent: CodingAgentName =
            input.preferredAgent && agents.includes(input.preferredAgent)
              ? input.preferredAgent
              : agents[0];

          const leaseId = crypto.randomUUID();
          await c.db.execute(
            `INSERT INTO leases (id, project_id, kind, machine_id, token_account_id, started_at, expires_at)
             VALUES (?, ?, 'machine', ?, ?, ?, ?)`,
            leaseId,
            input.projectId,
            candidate.id,
            unsealedToken ? availableToken?.id || null : null,
            now,
            now + LEASE_TTL_MS,
          );
          c.broadcast("resourcesChanged", { reason: "lease_acquired" });
          liveBus.emitUpdate({ topic: "resources", reason: "lease_acquired" });

          return {
            leaseId,
            projectId: input.projectId,
            kind: "machine",
            machineId: candidate.id,
            machineName: candidate.name,
            permissionMode: candidate.permission_mode === "auto" ? "auto" : "default",
            agent: chosenAgent,
            tokenAccountId: unsealedToken ? availableToken?.id || null : null,
            tokenAccount: unsealedToken,
          };
        }

        // If strictly machine-only and no machine is online, wait for one.
        if (input.executionKind === "machine") {
          return null;
        }
      }

      // Lightweight 2c4g Pi slot (cap at 3 concurrent lightweight runs on 2c4g)
      const lightweightLeases = await c.db.execute<{ cnt: number }>(
        "SELECT COUNT(*) as cnt FROM leases WHERE kind = 'lightweight'",
      );
      if (Number(lightweightLeases[0]?.cnt || 0) >= 3) {
        return null;
      }

      const leaseId = crypto.randomUUID();
      await c.db.execute(
        `INSERT INTO leases (id, project_id, kind, machine_id, token_account_id, started_at, expires_at)
         VALUES (?, ?, 'lightweight', NULL, ?, ?, ?)`,
        leaseId,
        input.projectId,
        unsealedToken ? availableToken?.id || null : null,
        now,
        now + LEASE_TTL_MS,
      );
      c.broadcast("resourcesChanged", { reason: "lease_acquired" });
      liveBus.emitUpdate({ topic: "resources", reason: "lease_acquired" });

      return {
        leaseId,
        projectId: input.projectId,
        kind: "lightweight",
        machineId: null,
        machineName: "2c4g · Pi",
        permissionMode: "default",
        agent: "pi",
        tokenAccountId: unsealedToken ? availableToken?.id || null : null,
        tokenAccount: unsealedToken,
      };
    },

    releaseLease: async (
      c,
      input: { leaseId: string; runId?: string; projectId: string; tokensUsed?: number },
    ): Promise<void> => {
      const [lease] = await c.db.execute<{ token_account_id: string | null; machine_id: string | null }>(
        "SELECT token_account_id, machine_id FROM leases WHERE id = ?",
        input.leaseId,
      );
      await c.db.execute("DELETE FROM leases WHERE id = ?", input.leaseId);

      const tokens = Math.max(0, Math.floor(input.tokensUsed || 0));
      if (tokens > 0 && input.runId) {
        const day = todayKey();
        const existing = await c.db.execute<{ run_id: string }>(
          "SELECT run_id FROM usage_ledger WHERE run_id = ?",
          input.runId,
        );
        if (!existing.length) {
          await c.db.execute(
            `INSERT INTO usage_ledger (run_id, project_id, token_account_id, machine_id, tokens, usage_day, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            input.runId,
            input.projectId,
            lease?.token_account_id || null,
            lease?.machine_id || null,
            tokens,
            day,
            Date.now(),
          );
          if (lease?.token_account_id) {
            const [tok] = await c.db.execute<TokenRow>(
              "SELECT tokens_used_today, usage_day FROM token_accounts WHERE id = ?",
              lease.token_account_id,
            );
            if (tok) {
              const prev = tok.usage_day === day ? Number(tok.tokens_used_today || 0) : 0;
              await c.db.execute(
                "UPDATE token_accounts SET tokens_used_today = ?, usage_day = ? WHERE id = ?",
                prev + tokens,
                day,
                lease.token_account_id,
              );
            }
          }
        }
      }
      c.broadcast("resourcesChanged", { reason: "lease_released" });
      liveBus.emitUpdate({ topic: "resources", reason: "lease_released" });
    },
  },
});
