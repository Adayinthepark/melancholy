import { useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  GripVertical,
  Pause,
  Play,
  Plus,
  SlidersHorizontal,
  ArrowUp,
  ArrowDown,
  Lock,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { patch, post } from "@/lib/api";
import type { ProjectStatus, ProjectSummary, Visibility, WorkspaceSnapshot } from "@shared/types";

export function ListPage({
  workspace,
  scope,
  onScopeChange,
  onOpenProject,
  onRefresh,
}: {
  workspace: WorkspaceSnapshot;
  scope: "all" | "mine" | "org";
  onScopeChange: (scope: "all" | "mine" | "org") => void;
  onOpenProject: (id: string) => void;
  onRefresh: () => Promise<void>;
}) {
  const [title, setTitle] = useState("");
  const [showOptions, setShowOptions] = useState(false);
  const [repoUrl, setRepoUrl] = useState("");
  const [visibility, setVisibility] = useState<Visibility>("org");
  const [creating, setCreating] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);

  const needsYou = workspace.projects.filter((p) => p.status === "needs_you");
  const active = workspace.projects.filter((p) => p.status === "active");
  const backlog = workspace.projects.filter(
    (p) => p.status === "idea" || p.status === "paused",
  );
  const done = workspace.projects.filter((p) => p.status === "done");

  async function captureIdea(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = title.trim();
    if (!cleaned || creating) return;
    setCreating(true);
    try {
      await post("/projects", {
        title: cleaned,
        repoUrl: repoUrl.trim() || null,
        visibility,
      });
      setTitle("");
      setRepoUrl("");
      setShowOptions(false);
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not add idea");
    } finally {
      setCreating(false);
    }
  }

  async function setStatus(p: ProjectSummary, status: ProjectStatus) {
    try {
      await patch(`/projects/${p.id}`, { status });
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Update failed");
    }
  }

  async function triggerRun(p: ProjectSummary) {
    try {
      await post(`/projects/${p.id}/run`);
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Run failed");
    }
  }

  async function commitReorder(
    orderedIds: string[],
    statusPatch?: { id: string; status: ProjectStatus },
  ) {
    try {
      await post("/projects/reorder", { orderedIds, statusPatch });
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Reorder failed");
    }
  }

  async function moveRelative(list: ProjectSummary[], index: number, delta: -1 | 1) {
    const targetIndex = index + delta;
    if (targetIndex < 0 || targetIndex >= list.length) return;
    const copy = [...list];
    const [moved] = copy.splice(index, 1);
    copy.splice(targetIndex, 0, moved);
    const otherIds = workspace.projects
      .filter((p) => !list.some((x) => x.id === p.id))
      .map((p) => p.id);
    await commitReorder([...copy.map((p) => p.id), ...otherIds]);
  }

  async function handleDropOnRow(target: ProjectSummary) {
    if (!dragId || dragId === target.id) {
      setDragId(null);
      setDragOverId(null);
      return;
    }
    const allIds = workspace.projects.map((p) => p.id).filter((id) => id !== dragId);
    const targetIdx = allIds.indexOf(target.id);
    allIds.splice(targetIdx === -1 ? 0 : targetIdx, 0, dragId);
    const dragged = workspace.projects.find((p) => p.id === dragId);
    const statusPatch =
      dragged && dragged.status !== target.status
        ? { id: dragged.id, status: target.status }
        : undefined;
    setDragId(null);
    setDragOverId(null);
    await commitReorder(allIds, statusPatch);
  }

  function renderRow(p: ProjectSummary, list: ProjectSummary[], index: number, priorityShade = false) {
    const isRunning = p.activeRunState === "running";
    const isWaiting = p.activeRunState === "waiting" || p.status === "needs_you";
    const dotState = isRunning
      ? "running"
      : isWaiting
        ? "needs_you"
        : p.status === "done"
          ? "done"
          : "idle";

    // Subtle monochrome priority weight: top items in Active feel crispest
    const opacityClass =
      priorityShade && index > 2 ? "opacity-85 hover:opacity-100" : "";

    return (
      <div
        key={p.id}
        draggable
        onDragStart={() => setDragId(p.id)}
        onDragOver={(e) => {
          e.preventDefault();
          setDragOverId(p.id);
        }}
        onDragLeave={() => {
          if (dragOverId === p.id) setDragOverId(null);
        }}
        onDrop={(e) => {
          e.preventDefault();
          void handleDropOnRow(p);
        }}
        onDragEnd={() => {
          setDragId(null);
          setDragOverId(null);
        }}
        data-project-id={p.id}
        className={`group flex items-center gap-3 px-3.5 py-3 bg-[var(--surface)] transition-colors border-b border-[var(--rule)] last:border-b-0 hover:bg-[var(--surface-hover)] ${opacityClass} ${
          dragOverId === p.id ? "ring-1 ring-[var(--ink)] ring-inset" : ""
        }`}
      >
        <span
          className="cursor-grab text-[var(--ink-faint)] opacity-0 group-hover:opacity-100 transition-opacity touch-none hidden sm:inline-flex"
          title="Drag to reprioritize"
          aria-hidden="true"
        >
          <GripVertical className="size-3.5" />
        </span>

        <span className="status-dot" data-state={dotState} title={p.status} />

        <button
          type="button"
          onClick={() => onOpenProject(p.id)}
          className="flex-1 min-w-0 text-left cursor-pointer"
        >
          <div className="flex items-center gap-1.5">
            <span
              className={`text-[14.5px] font-medium truncate ${
                p.status === "done" ? "line-through text-[var(--ink-muted)]" : ""
              }`}
            >
              {p.title}
            </span>
            {p.visibility === "private" && (
              <Lock className="size-3 text-[var(--ink-faint)] shrink-0" aria-label="Private" />
            )}
            {p.activeMachineName && isRunning && (
              <span className="text-[11px] font-mono text-[var(--ink-muted)] shrink-0">
                {p.activeMachineName}
              </span>
            )}
          </div>
          <p className="text-[12.5px] text-[var(--ink-muted)] truncate mt-0.5">
            {p.latestSummary || p.nextStep || "No updates yet"}
          </p>
        </button>

        <div className="flex items-center gap-0.5 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100 transition-opacity shrink-0">
          {list.length > 1 && p.status === "active" && (
            <>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`Move ${p.title} up`}
                disabled={index === 0}
                onClick={() => void moveRelative(list, index, -1)}
              >
                <ArrowUp className="size-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`Move ${p.title} down`}
                disabled={index === list.length - 1}
                onClick={() => void moveRelative(list, index, 1)}
              >
                <ArrowDown className="size-3.5" />
              </Button>
            </>
          )}

          {p.status !== "active" && p.status !== "done" && (
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={`Start ${p.title}`}
              title="Activate & run"
              onClick={() => void triggerRun(p)}
            >
              <Play className="size-3.5" />
            </Button>
          )}
          {p.status === "active" && (
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={`Pause ${p.title}`}
              title="Pause"
              onClick={() => void setStatus(p, "paused")}
            >
              <Pause className="size-3.5" />
            </Button>
          )}
          {p.status !== "done" && (
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={`Mark ${p.title} done`}
              title="Mark done"
              onClick={() => void setStatus(p, "done")}
            >
              <Check className="size-3.5" />
            </Button>
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto w-full max-w-[680px] px-3 sm:px-4 pb-16 pt-3">
      {/* Scope switch + Auto-drive mode hint */}
      <div className="flex items-center justify-between mb-3 px-0.5">
        <div className="inline-flex items-center gap-0.5 rounded-lg bg-[var(--surface)] border border-[var(--rule)] p-0.5 text-[12px]">
          {(
            [
              ["all", "All"],
              ["mine", "Mine"],
              ["org", "Org"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => onScopeChange(id)}
              className={`px-2.5 py-1 rounded-md font-medium transition-colors cursor-pointer ${
                scope === id
                  ? "bg-[var(--ink)] text-[var(--accent-fg)]"
                  : "text-[var(--ink-muted)] hover:text-[var(--ink)]"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
        <span className="text-[12px] text-[var(--ink-muted)]">
          Auto-drive:{" "}
          <strong className="font-medium text-[var(--ink)]">
            {workspace.settings.defaultAutoDrive}
          </strong>
        </span>
      </div>

      {/* Clear-style single-line quick capture */}
      <form
        onSubmit={captureIdea}
        className="mb-5 rounded-2xl border border-[var(--rule)] bg-[var(--surface)] shadow-xs overflow-hidden"
      >
        <div className="flex items-center gap-2 px-3.5 py-2.5">
          <Plus className="size-4 text-[var(--ink-muted)] shrink-0" />
          <input
            aria-label="Capture an idea"
            placeholder={
              workspace.settings.defaultAutoDrive === "aggressive"
                ? "Capture an idea… (Enter starts auto-drive immediately)"
                : "Capture an idea… (Enter adds to backlog)"
            }
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            disabled={creating}
            className="flex-1 bg-transparent text-[15px] outline-none placeholder:text-[var(--ink-faint)]"
          />
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Idea options"
            onClick={() => setShowOptions((v) => !v)}
          >
            <SlidersHorizontal className="size-3.5" />
          </Button>
          {title.trim() && (
            <Button type="submit" size="xs" disabled={creating}>
              {creating ? "Adding…" : "Add"}
            </Button>
          )}
        </div>
        {showOptions && (
          <div className="flex flex-wrap items-center gap-2 border-t border-[var(--rule)] bg-[var(--surface-subtle)] px-3.5 py-2 text-[12px]">
            <input
              aria-label="Repository URL (optional)"
              placeholder="Git repo URL or local path (optional)"
              value={repoUrl}
              onChange={(e) => setRepoUrl(e.target.value)}
              className="flex-1 min-w-[200px] bg-transparent outline-none text-[12.5px] font-mono placeholder:text-[var(--ink-faint)]"
            />
            <select
              aria-label="Visibility"
              value={visibility}
              onChange={(e) => setVisibility(e.target.value as Visibility)}
              className="rounded-md border border-[var(--rule)] bg-[var(--surface)] px-2 py-1 text-[12px]"
            >
              <option value="org">Org</option>
              <option value="private">Private</option>
            </select>
          </div>
        )}
      </form>

      {/* Group 1: Needs You */}
      {needsYou.length > 0 && (
        <section aria-label="Needs you" className="mb-5">
          <h2 className="px-1 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
            Needs you · {needsYou.length}
          </h2>
          <div className="rounded-2xl border border-[var(--rule-strong)] bg-[var(--surface)] overflow-hidden shadow-2xs">
            {needsYou.map((p, i) => renderRow(p, needsYou, i))}
          </div>
        </section>
      )}

      {/* Group 2: Active / Auto-driving */}
      <section aria-label="Active projects" className="mb-5">
        <div className="flex items-center justify-between px-1 mb-1.5">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
            Active · {active.length}
          </h2>
          {active.length > 1 && (
            <span className="text-[11px] text-[var(--ink-faint)]">
              Higher = higher resource priority
            </span>
          )}
        </div>
        {active.length > 0 ? (
          <div className="rounded-2xl border border-[var(--rule)] bg-[var(--surface)] overflow-hidden">
            {active.map((p, i) => renderRow(p, active, i, true))}
          </div>
        ) : (
          <div className="rounded-2xl border border-dashed border-[var(--rule)] px-4 py-6 text-center text-[13px] text-[var(--ink-muted)]">
            No active projects right now. Type an idea above to start pushing it forward.
          </div>
        )}
      </section>

      {/* Group 3: Ideas / Paused */}
      {backlog.length > 0 && (
        <section aria-label="Ideas and paused" className="mb-5">
          <h2 className="px-1 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)]">
            Ideas & Paused · {backlog.length}
          </h2>
          <div className="rounded-2xl border border-[var(--rule)] bg-[var(--surface)] overflow-hidden">
            {backlog.map((p, i) => renderRow(p, backlog, i))}
          </div>
        </section>
      )}

      {/* Group 4: Done (collapsed by default) */}
      {done.length > 0 && (
        <section aria-label="Completed projects">
          <button
            type="button"
            onClick={() => setShowDone((v) => !v)}
            className="flex items-center gap-1 px-1 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--ink-muted)] hover:text-[var(--ink)] cursor-pointer"
          >
            {showDone ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
            Done · {done.length}
          </button>
          {showDone && (
            <div className="rounded-2xl border border-[var(--rule)] bg-[var(--surface)] overflow-hidden">
              {done.map((p, i) => renderRow(p, done, i))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}
