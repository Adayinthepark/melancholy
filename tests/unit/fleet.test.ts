import crypto from "node:crypto";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { setupTest } from "rivetkit/test";
import { registry } from "../../server/registry.js";
import { runProjectStep } from "../../server/runtime/scheduler.js";

process.env.WORKSPACE_KEY = "unit-test-workspace-key-at-least-32-characters";
process.env.MASTER_KEY = "1".repeat(64);
process.env.PI_MODE = "mock";

describe("Melancholy v2 Rivet Actors & Auto-Drive", () => {
  beforeAll(async () => {
    registry.config.test = { ...registry.config.test, enabled: true };
    registry.config.noWelcome = true;
    await registry.startAndWait();
  }, 60_000);

  afterAll(async () => {
    await registry.shutdown();
  });

  test("auth, invites, visibility ACLs, and Clear priority ordering", async (c) => {
    const { client } = await setupTest(c, registry);
    const scope = "ws-" + crypto.randomUUID().slice(0, 8);
    const ws = client.workspace.getOrCreate([scope]);

    const ownerLogin = await ws.loginWithWorkspaceKey(process.env.WORKSPACE_KEY!);
    expect(ownerLogin.member.role).toBe("owner");
    const verified = await ws.verifySession(ownerLogin.token);
    expect(verified?.id).toBe(ownerLogin.member.id);

    // One-use invite flow
    const invite = await ws.createInvite(ownerLogin.member.id);
    const redeemed = await ws.redeemInvite({
      code: invite.code,
      username: "alice",
      name: "Alice",
      password: "strong-password-123",
    });
    expect(redeemed.member.username).toBe("alice");
    await expect(
      ws.redeemInvite({
        code: invite.code,
        username: "bob",
        name: "Bob",
        password: "strong-password-123",
      }),
    ).rejects.toThrow(/invalid or expired/i);

    // Private project isolation
    const orgProj = await ws.createProject({
      title: "Shared Org Launch",
      ownerId: ownerLogin.member.id,
      visibility: "org",
    });
    const privProj = await ws.createProject({
      title: "Owner Private Idea",
      ownerId: ownerLogin.member.id,
      visibility: "private",
    });

    // Aggressive default puts new ideas straight into active
    expect(orgProj.status).toBe("active");
    expect(privProj.status).toBe("active");

    const aliceProjects = await ws.listProjects({ viewerId: redeemed.member.id });
    expect(aliceProjects.map((p) => p.id)).toEqual([orgProj.id]);

    const ownerProjects = await ws.listProjects({ viewerId: ownerLogin.member.id });
    expect(ownerProjects.map((p) => p.id)).toEqual([privProj.id, orgProj.id]);

    // Reordering flips rank
    await ws.reorderProjects({ orderedIds: [orgProj.id, privProj.id] });
    const reordered = await ws.listProjects({ viewerId: ownerLogin.member.id });
    expect(reordered.map((p) => p.id)).toEqual([orgProj.id, privProj.id]);

    // Deactivating member revokes session immediately
    await ws.deactivateMember(redeemed.member.id);
    expect(await ws.verifySession(redeemed.token)).toBeNull();
  });

  test("resource pool encrypts keys, has no per-key cap, and accounts usage idempotently", async (c) => {
    const { client } = await setupTest(c, registry);
    const scope = "res-" + crypto.randomUUID().slice(0, 8);
    const res = client.resources.getOrCreate([scope]);

    const tok = await res.addTokenAccount({
      name: "OpenAI Primary",
      provider: "openai",
      apiKey: "sk-secret-value-never-exposed",
      defaultModel: "gpt-4.1-mini",
    });
    expect(tok.name).toBe("OpenAI Primary");
    expect(tok.dailyTokenLimit).toBe(0);
    const snap = await res.getSnapshot(0);
    expect(JSON.stringify(snap)).not.toContain("sk-secret-value-never-exposed");

    const lease1 = await res.acquireLease({
      projectId: "proj-1",
      executionKind: "lightweight",
      hasRepo: false,
      globalDailyTokenLimit: 0,
    });
    expect(lease1?.kind).toBe("lightweight");
    expect(lease1?.tokenAccount?.apiKey).toBe("sk-secret-value-never-exposed");

    // Releasing with the same runId twice must only count tokens once
    await res.releaseLease({
      leaseId: lease1!.leaseId,
      runId: "run-dedup-1",
      projectId: "proj-1",
      tokensUsed: 600,
    });
    await res.releaseLease({
      leaseId: lease1!.leaseId,
      runId: "run-dedup-1",
      projectId: "proj-1",
      tokensUsed: 600,
    });
    const afterRelease = await res.getSnapshot(0);
    expect(afterRelease.usedDailyTokens).toBe(600);

    // Unlimited key still grants leases without artificial per-key cap
    const lease2 = await res.acquireLease({
      projectId: "proj-2",
      executionKind: "lightweight",
      hasRepo: false,
      globalDailyTokenLimit: 0,
    });
    expect(lease2?.tokenAccount?.apiKey).toBe("sk-secret-value-never-exposed");
    await res.releaseLease({
      leaseId: lease2!.leaseId,
      projectId: "proj-2",
    });

    // Optional explicit limit still blocks when configured (> 0)
    const leaseBlocked = await res.acquireLease({
      projectId: "proj-3",
      executionKind: "lightweight",
      hasRepo: false,
      globalDailyTokenLimit: 500,
    });
    expect(leaseBlocked).toBeNull();
  });

  test("project step drafts brief, deduplicates events, and resolves needs_you approval", async (c) => {
    const { client } = await setupTest(c, registry);
    const scope = "proj-" + crypto.randomUUID().slice(0, 8);
    const ws = client.workspace.getOrCreate([scope]);
    const owner = await ws.loginWithWorkspaceKey(process.env.WORKSPACE_KEY!);

    const created = await ws.createProject({
      title: "Build Mini Billing",
      ownerId: owner.member.id,
    });
    const proj = client.project.getOrCreate([created.id]);
    await proj.init({
      id: created.id,
      title: created.title,
      status: created.status,
      autoDrive: created.autoDrive,
      executionKind: created.executionKind,
      preferredAgent: created.preferredAgent,
      repoUrl: created.repoUrl,
      latestSummary: created.latestSummary,
      visibility: created.visibility,
      ownerId: created.ownerId,
      createdAt: created.createdAt,
    });

    // Idempotent event append
    await proj.appendEvent({
      runId: "r-dup",
      eventIndex: 1,
      kind: "activity",
      authorName: "test",
      text: "initial",
      activity: { title: "Check", status: "running" },
    });
    await proj.appendEvent({
      runId: "r-dup",
      eventIndex: 1,
      kind: "activity",
      authorName: "test",
      text: "updated",
      activity: { title: "Check", status: "succeeded" },
    });
    const afterDup = await proj.getDetail();
    expect(afterDup?.events.filter((e) => e.runId === "r-dup")).toHaveLength(1);
    expect(afterDup?.events[0].activity?.status).toBe("succeeded");

    // Run bounded lightweight Pi step -> drafts brief and surfaces needs_you
    const step = await runProjectStep(client, created.id, "initial capture", {
      force: true,
      scopeKey: scope,
    });
    expect(step.started).toBe(true);

    const detail = await proj.getDetail();
    expect(detail?.meta.brief).toContain("Build Mini Billing");
    expect(detail?.meta.status).toBe("needs_you");

    const approvalEvent = detail?.events.find(
      (e) => e.kind === "approval" && e.approval?.state === "pending",
    );
    expect(approvalEvent?.approval).toBeTruthy();

    const answered = await proj.answerApproval({
      approvalId: approvalEvent!.approval!.approvalId,
      answer: "Refine plan & research",
      answeredBy: owner.member.id,
      answeredByName: owner.member.name,
    });
    expect(answered.remainingPending).toBe(0);
    expect(answered.approval.state).toBe("answered");
  });
});
