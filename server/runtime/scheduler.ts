import crypto from "node:crypto";
import type { Client } from "rivetkit/client";
import type { AppRegistry } from "../registry.js";
import type { LeaseGrant } from "../actors/resources.js";
import { runLightweightPiStep } from "./pi-worker.js";
import { runMachineSandboxStep } from "./sandbox-bridge.js";
import type { AutoDriveMode, WorkspaceAutoDrive } from "../../shared/types.js";

const inFlight = new Map<string, { runId: string; cancelled: boolean }>();

export function isProjectInFlight(projectId: string): boolean {
  return inFlight.has(projectId);
}

export function markRunCancelled(projectId: string): boolean {
  const entry = inFlight.get(projectId);
  if (!entry) return false;
  entry.cancelled = true;
  return true;
}

function resolveAutoDrive(
  projectMode: AutoDriveMode,
  workspaceDefault: WorkspaceAutoDrive,
): WorkspaceAutoDrive {
  return projectMode === "inherit" ? workspaceDefault : projectMode;
}

export async function runProjectStep(
  client: Client<AppRegistry>,
  projectId: string,
  triggerReason: string,
  options: { force?: boolean; scopeKey?: string } = {},
): Promise<{ started: boolean; reason?: string; runId?: string }> {
  if (inFlight.has(projectId)) {
    return { started: false, reason: "already_running" };
  }

  const scopeKey = options.scopeKey || process.env.WORKSPACE_ACTOR_KEY || "default";
  const workspace = client.workspace.getOrCreate([scopeKey]);
  const resources = client.resources.getOrCreate([scopeKey]);
  const project = client.project.getOrCreate([projectId]);

  const [settings, detail] = await Promise.all([
    workspace.getSettings(),
    project.getDetail(),
  ]);
  if (!detail) return { started: false, reason: "project_not_found" };

  const meta = detail.meta;
  if (!options.force) {
    const effective = resolveAutoDrive(meta.autoDrive, settings.defaultAutoDrive);
    if (effective === "off") return { started: false, reason: "auto_drive_off" };
    if (meta.status !== "active") return { started: false, reason: `status_${meta.status}` };
    const pending = await project.countPendingApprovals();
    if (pending > 0) return { started: false, reason: "pending_approval" };
    if (meta.tokensUsedToday >= meta.dailyTokenLimit) {
      return { started: false, reason: "project_budget_exhausted" };
    }
    if (meta.lastRunAt && Date.now() - meta.lastRunAt < settings.stepCooldownSec * 1000) {
      return { started: false, reason: "cooldown" };
    }
  }

  const lease: LeaseGrant | null = await resources.acquireLease({
    projectId,
    executionKind: meta.executionKind,
    hasRepo: Boolean(meta.repoUrl),
    preferredAgent: meta.preferredAgent,
    globalDailyTokenLimit: settings.globalDailyTokenLimit,
  });

  if (!lease) {
    return { started: false, reason: "no_capacity" };
  }

  const runId = crypto.randomUUID();
  const state = { runId, cancelled: false };
  inFlight.set(projectId, state);

  let eventIdx = 0;
  let tokensUsed = 0;

  try {
    await project.updateMeta({
      activeRunState: "running",
      activeRunId: runId,
      activeMachineId: lease.machineId,
      activeMachineName: lease.machineName,
      latestSummary:
        lease.kind === "machine"
          ? `Running ${lease.agent} on ${lease.machineName}…`
          : "Running lightweight pass on 2c4g…",
    });
    await workspace.syncProjectIndex({
      id: projectId,
      activeRunState: "running",
      activeMachineName: lease.machineName,
      latestSummary:
        lease.kind === "machine"
          ? `Running ${lease.agent} on ${lease.machineName}…`
          : "Running lightweight pass on 2c4g…",
    });

    if (lease.kind === "machine" && lease.machineId) {
      const prompt = [
        `Project: ${meta.title}`,
        meta.brief ? `Brief:\n${meta.brief}` : "",
        meta.nextStep ? `Next step: ${meta.nextStep}` : "",
        `Trigger: ${triggerReason}`,
        "Advance the highest-leverage next step cleanly, run relevant checks, and finish with a crisp summary.",
      ]
        .filter(Boolean)
        .join("\n\n");

      const machineRes = await runMachineSandboxStep({
        machineId: lease.machineId,
        permissionMode: lease.permissionMode,
        agent: lease.agent,
        project: meta,
        prompt,
        onActivity: async (title, status, detailText) => {
          await project.appendEvent({
            runId,
            eventIndex: ++eventIdx,
            kind: "activity",
            authorName: lease.machineName || lease.agent,
            text: title,
            activity: { title, status, detail: detailText },
          });
        },
        onAssistantDelta: async () => {
          /* final assistant output committed below */
        },
        onPermissionRequest: async (req) => {
          await project.appendEvent({
            runId,
            eventIndex: ++eventIdx,
            kind: "approval",
            authorName: lease.machineName || lease.agent,
            text: req.prompt,
            approval: {
              approvalId: req.approvalId,
              kind: "permission",
              prompt: req.prompt,
              detail: req.detail,
              options: [
                { id: "approve", label: "Approve once" },
                { id: "reject", label: "Reject" },
              ],
              allowFreeText: false,
              state: "pending",
            },
          });
          const pendingCount = await project.countPendingApprovals();
          await project.updateMeta({
            status: "needs_you",
            activeRunState: "waiting",
            latestSummary: `Waiting for approval: ${req.prompt.slice(0, 70)}`,
          });
          await workspace.syncProjectIndex({
            id: projectId,
            status: "needs_you",
            activeRunState: "waiting",
            pendingApprovalCount: pendingCount,
            latestSummary: `Waiting for approval: ${req.prompt.slice(0, 70)}`,
          });
          await workspace.notifyProjectAlert({
            projectId,
            title: `${meta.title} · Needs approval`,
            body: req.prompt,
            targetOwnerId: meta.ownerId,
            visibility: meta.visibility,
          });
        },
      });

      tokensUsed = machineRes.tokensUsed;
      if (state.cancelled) return { started: true, runId };

      await project.appendEvent({
        runId,
        eventIndex: ++eventIdx,
        kind: "assistant",
        authorName: `${lease.machineName || "Machine"} · ${lease.agent}`,
        text: machineRes.replyText,
      });

      const pendingAfter = await project.countPendingApprovals();
      const nextStatus = pendingAfter > 0 ? "needs_you" : "active";
      await project.updateMeta({
        status: nextStatus,
        sessionId: machineRes.sessionId,
        worktreePath: machineRes.worktreePath,
        latestSummary: machineRes.summary,
        activeRunState: "idle",
        activeRunId: null,
        activeMachineId: null,
        activeMachineName: null,
        consecutiveFailures: 0,
        lastRunAt: Date.now(),
        addTokens: tokensUsed,
      });
      await workspace.syncProjectIndex({
        id: projectId,
        status: nextStatus,
        latestSummary: machineRes.summary,
        activeRunState: "idle",
        activeMachineName: null,
        pendingApprovalCount: pendingAfter,
        addTokens: tokensUsed,
      });
    } else {
      const piRes = await runLightweightPiStep({
        project: meta,
        recentEvents: detail.events,
        tokenAccount: lease.tokenAccount,
        triggerReason,
        onActivity: async (title, status, detailText) => {
          await project.appendEvent({
            runId,
            eventIndex: ++eventIdx,
            kind: "activity",
            authorName: "2c4g · Pi",
            text: title,
            activity: { title, status, detail: detailText },
          });
        },
      });

      tokensUsed = piRes.tokensUsed;
      if (state.cancelled) return { started: true, runId };

      await project.appendEvent({
        runId,
        eventIndex: ++eventIdx,
        kind: "assistant",
        authorName: "2c4g · Pi",
        text: piRes.replyText,
      });

      let nextStatus = meta.status;
      if (piRes.outcome === "needs_human") {
        nextStatus = "needs_you";
        const approvalId = "q-" + crypto.randomUUID().slice(0, 8);
        await project.appendEvent({
          runId,
          eventIndex: ++eventIdx,
          kind: "approval",
          authorName: "2c4g · Pi",
          text: piRes.question?.prompt || "Decision needed to proceed.",
          approval: {
            approvalId,
            kind: "question",
            prompt: piRes.question?.prompt || "Decision needed to proceed.",
            detail: piRes.question?.detail,
            options: piRes.question?.options,
            allowFreeText: true,
            state: "pending",
          },
        });
      } else if (piRes.outcome === "done") {
        nextStatus = "done";
      } else {
        nextStatus = "active";
      }

      const pendingCount = await project.countPendingApprovals();
      await project.updateMeta({
        brief: piRes.briefPatch ?? meta.brief,
        status: nextStatus,
        latestSummary: piRes.summary,
        nextStep: piRes.nextStep,
        activeRunState: "idle",
        activeRunId: null,
        activeMachineId: null,
        activeMachineName: null,
        consecutiveFailures: 0,
        lastRunAt: Date.now(),
        addTokens: tokensUsed,
      });
      await workspace.syncProjectIndex({
        id: projectId,
        status: nextStatus,
        latestSummary: piRes.summary,
        nextStep: piRes.nextStep,
        activeRunState: "idle",
        activeMachineName: null,
        pendingApprovalCount: pendingCount,
        addTokens: tokensUsed,
      });

      if (nextStatus === "needs_you") {
        await workspace.notifyProjectAlert({
          projectId,
          title: `${meta.title} · Needs you`,
          body: piRes.question?.prompt || piRes.summary,
          targetOwnerId: meta.ownerId,
          visibility: meta.visibility,
        });
      } else if (nextStatus === "done") {
        await workspace.notifyProjectAlert({
          projectId,
          title: `${meta.title} · Ready`,
          body: piRes.summary,
          targetOwnerId: meta.ownerId,
          visibility: meta.visibility,
        });
      }
    }

    return { started: true, runId };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const failures = meta.consecutiveFailures + 1;
    const escalated = failures >= settings.maxConsecutiveFailures;
    const nextStatus = escalated ? "needs_you" : meta.status;
    const summary = escalated
      ? `Paused after ${failures} failures: ${message.slice(0, 60)}`
      : `Step error: ${message.slice(0, 80)}`;

    await project.appendEvent({
      runId,
      eventIndex: ++eventIdx,
      kind: "system",
      authorName: "Scheduler",
      text: `Run failed: ${message}`,
    });
    const pendingCount = await project.countPendingApprovals();
    await project.updateMeta({
      status: nextStatus,
      latestSummary: summary,
      activeRunState: "idle",
      activeRunId: null,
      activeMachineId: null,
      activeMachineName: null,
      consecutiveFailures: failures,
      lastRunAt: Date.now(),
      addTokens: tokensUsed,
    });
    await workspace.syncProjectIndex({
      id: projectId,
      status: nextStatus,
      latestSummary: summary,
      activeRunState: "idle",
      activeMachineName: null,
      pendingApprovalCount: pendingCount,
      addTokens: tokensUsed,
    });

    if (escalated) {
      await workspace.notifyProjectAlert({
        projectId,
        title: `${meta.title} · Needs attention`,
        body: summary,
        targetOwnerId: meta.ownerId,
        visibility: meta.visibility,
      });
    }
    return { started: true, runId, reason: message };
  } finally {
    inFlight.delete(projectId);
    await resources
      .releaseLease({ leaseId: lease.leaseId, runId, projectId, tokensUsed })
      .catch(() => {});
  }
}

export async function fleetTick(
  client: Client<AppRegistry>,
  scopeKey = process.env.WORKSPACE_ACTOR_KEY || "default",
): Promise<string[]> {
  const workspace = client.workspace.getOrCreate([scopeKey]);
  const [settings, projects] = await Promise.all([
    workspace.getSettings(),
    workspace.listAllProjectsInternal(),
  ]);

  const startedIds: string[] = [];
  for (const p of projects) {
    if (p.status !== "active") continue;
    if (p.activeRunState !== "idle") continue;
    if (p.pendingApprovalCount > 0) continue;
    if (isProjectInFlight(p.id)) continue;
    const effective = resolveAutoDrive(p.autoDrive, settings.defaultAutoDrive);
    if (effective === "off") continue;
    if (p.tokensUsedToday >= p.dailyTokenLimit) continue;

    // Launch in background so multiple projects can run concurrently across pool slots
    const detail = await client.project.getOrCreate([p.id]).getDetail();
    if (!detail) continue;
    if (
      detail.meta.lastRunAt &&
      Date.now() - detail.meta.lastRunAt < settings.stepCooldownSec * 1000
    ) {
      continue;
    }

    startedIds.push(p.id);
    void runProjectStep(client, p.id, "auto-drive schedule", { scopeKey }).catch(() => {});
  }
  return startedIds;
}
