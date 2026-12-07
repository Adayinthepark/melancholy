import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

function safeId(value) {
  const cleaned = String(value || "").replace(/[^a-zA-Z0-9_-]/g, "");
  if (!cleaned) throw new Error("Invalid projectId for worktree.");
  return cleaned.slice(0, 64);
}

async function pathExists(p) {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

async function git(args, cwd) {
  return execFileAsync("git", args, {
    cwd,
    env: { ...process.env, GIT_TERMINAL_PROMPT: "0" },
    timeout: 120_000,
  });
}

/**
 * Prepares an isolated working directory or git worktree for a projectId.
 * Safe to invoke repeatedly for the same projectId (idempotent).
 */
export async function prepareWorktree({ stateDir, projectId, repoUrl, defaultRepo, branch }) {
  const id = safeId(projectId);
  const worktreesRoot = path.join(stateDir, "worktrees");
  const reposRoot = path.join(stateDir, "repos");
  const workspacesRoot = path.join(stateDir, "workspaces");
  await fs.mkdir(worktreesRoot, { recursive: true });
  await fs.mkdir(reposRoot, { recursive: true });
  await fs.mkdir(workspacesRoot, { recursive: true });

  const targetRepo = (repoUrl && String(repoUrl).trim()) || (defaultRepo && String(defaultRepo).trim()) || "";
  if (!targetRepo) {
    const dir = path.join(workspacesRoot, id);
    await fs.mkdir(dir, { recursive: true });
    return { cwd: dir, isolated: true, kind: "directory" };
  }

  const worktreeDir = path.join(worktreesRoot, id);
  const branchName = branch?.trim() || `melancholy/${id.slice(0, 12)}`;

  if (await pathExists(path.join(worktreeDir, ".git"))) {
    return { cwd: worktreeDir, branch: branchName, isolated: true, kind: "git-worktree" };
  }

  // If targetRepo is an existing local git checkout, create worktree directly from it.
  if (await pathExists(path.join(targetRepo, ".git"))) {
    await git(["worktree", "add", "-B", branchName, worktreeDir], targetRepo);
    return { cwd: worktreeDir, branch: branchName, isolated: true, kind: "git-worktree" };
  }

  // Otherwise mirror-clone the remote/local repository once and branch a dedicated worktree.
  const repoHash = crypto.createHash("sha256").update(targetRepo).digest("hex").slice(0, 16);
  const bareDir = path.join(reposRoot, `${repoHash}.git`);
  if (!(await pathExists(bareDir))) {
    await git(["clone", "--bare", targetRepo, bareDir], reposRoot);
  } else {
    await git(["fetch", "--all", "--prune"], bareDir).catch(() => {});
  }

  await git(["worktree", "add", "-B", branchName, worktreeDir], bareDir);
  return { cwd: worktreeDir, branch: branchName, isolated: true, kind: "git-worktree" };
}
