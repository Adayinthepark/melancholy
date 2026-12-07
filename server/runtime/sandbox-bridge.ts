import { SandboxAgent } from "sandbox-agent";
import { callMachineRpc, createTunnelFetch } from "./tunnel.js";
import type { CodingAgentName, ProjectMeta } from "../../shared/types.js";

interface PendingPermission {
  resolve: (decision: "once" | "reject") => void;
  timer: ReturnType<typeof setTimeout>;
}

const pendingPermissions = new Map<string, PendingPermission>();

export function resolvePendingPermission(approvalId: string, answer: string): boolean {
  const pending = pendingPermissions.get(approvalId);
  if (!pending) return false;
  clearTimeout(pending.timer);
  pendingPermissions.delete(approvalId);
  const normalized = answer.trim().toLowerCase();
  const approved = ["approve", "once", "yes", "allow", "y", "true"].includes(normalized);
  pending.resolve(approved ? "once" : "reject");
  return true;
}

export interface MachineStepInput {
  machineId: string;
  permissionMode: "default" | "auto";
  agent: CodingAgentName;
  project: ProjectMeta;
  prompt: string;
  onActivity: (title: string, status: "running" | "succeeded" | "failed", detail?: string) => Promise<void>;
  onAssistantDelta: (text: string) => Promise<void>;
  onPermissionRequest: (req: {
    approvalId: string;
    prompt: string;
    detail?: string;
  }) => Promise<void>;
}

export interface MachineStepResult {
  sessionId: string;
  worktreePath: string;
  replyText: string;
  summary: string;
  tokensUsed: number;
}

export async function runMachineSandboxStep(input: MachineStepInput): Promise<MachineStepResult> {
  await input.onActivity("Preparing isolated git worktree", "running", input.project.repoUrl || undefined);
  const prepared = await callMachineRpc<{ cwd: string; branch?: string }>(
    input.machineId,
    "worktree.prepare",
    {
      projectId: input.project.id,
      repoUrl: input.project.repoUrl,
      branch: input.project.branch,
    },
    60_000,
  );
  await input.onActivity("Preparing isolated git worktree", "succeeded", prepared.cwd);

  const sdk = await SandboxAgent.connect({
    baseUrl: "http://sandbox.local",
    fetch: createTunnelFetch(input.machineId),
    waitForHealth: { timeoutMs: 20_000 },
  });

  try {
    let session = input.project.sessionId
      ? await sdk.resumeSession(input.project.sessionId).catch(() => null)
      : null;

    if (!session) {
      await input.onActivity(`Starting ${input.agent} session`, "running", prepared.cwd);
      session = await sdk.createSession({
        agent: input.agent,
        cwd: prepared.cwd,
        mode: input.permissionMode,
      });
      await input.onActivity(`Starting ${input.agent} session`, "succeeded", session.id);
    }

    const chunks: string[] = [];
    const unsubscribe = session.onEvent((event: { eventIndex: number; sender: string; payload: unknown }) => {
      const payload = event.payload as Record<string, unknown> | null;
      if (!payload) return;
      const text =
        typeof payload.text === "string"
          ? payload.text
          : typeof payload.content === "string"
            ? payload.content
            : null;
      if (text && event.sender !== "client") {
        chunks.push(text);
        void input.onAssistantDelta(text);
      }
      if (typeof payload.toolName === "string" || typeof payload.tool === "string") {
        const title = String(payload.toolName || payload.tool);
        void input.onActivity(title, "succeeded", JSON.stringify(payload).slice(0, 400));
      }
    });

    session.onPermissionRequest((request: { id: string; description?: string; tool?: string; input?: unknown }) => {
      if (input.permissionMode === "auto") {
        void session!.respondPermission(request.id, "once");
        return;
      }
      const approvalId = `perm-${request.id}`;
      void input.onPermissionRequest({
        approvalId,
        prompt: request.description || `Allow ${request.tool || "tool execution"}?`,
        detail: request.input ? JSON.stringify(request.input, null, 2).slice(0, 1200) : undefined,
      });

      void new Promise<"once" | "reject">((resolve) => {
        const timer = setTimeout(() => {
          pendingPermissions.delete(approvalId);
          resolve("reject");
        }, 10 * 60_000);
        pendingPermissions.set(approvalId, { resolve, timer });
      }).then((decision) => {
        void session!.respondPermission(request.id, decision);
      });
    });

    try {
      await session.prompt([{ type: "text", text: input.prompt }]);
    } finally {
      unsubscribe();
    }

    const replyText = chunks.join("\n").trim() || `Completed ${input.agent} step in ${prepared.cwd}.`;
    const firstLine = replyText.split("\n").find((l) => l.trim()) || "Step completed";
    return {
      sessionId: session.id,
      worktreePath: prepared.cwd,
      replyText,
      summary: firstLine.replace(/^#+\s*/, "").slice(0, 100),
      tokensUsed: 0,
    };
  } finally {
    await sdk.dispose().catch(() => {});
  }
}
