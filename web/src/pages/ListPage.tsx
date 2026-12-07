import { Fragment, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  GripVertical,
  Inbox,
  Lock,
  Pause,
  Play,
  Plus,
  SlidersHorizontal,
} from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { patch, post } from "@/lib/api";
import type {
  ProjectStatus,
  ProjectSummary,
  Visibility,
  WorkspaceSnapshot,
} from "@shared/types";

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

  async function moveRelative(
    list: ProjectSummary[],
    index: number,
    delta: -1 | 1,
  ) {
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
    const allIds = workspace.projects
      .map((p) => p.id)
      .filter((id) => id !== dragId);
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

  function renderList(list: ProjectSummary[], priorityShade = false) {
    return list.map((p, index) => {
      const isRunning = p.activeRunState === "running";
      const isWaiting =
        p.activeRunState === "waiting" || p.status === "needs_you";
      const dotState = isRunning
        ? "running"
        : isWaiting
          ? "needs_you"
          : p.status === "done"
            ? "done"
            : "idle";

      const opacityClass =
        priorityShade && index > 2 ? "opacity-85 hover:opacity-100" : "";

      return (
        <Fragment key={p.id}>
          {index > 0 && <Separator />}
          <div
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
            className={`group flex items-center gap-2.5 px-3.5 py-3 transition-colors hover:bg-muted/40 sm:pl-2 ${opacityClass} ${
              dragOverId === p.id ? "ring-1 ring-ring ring-inset" : ""
            }`}
          >
            <span
              className="hidden cursor-grab touch-none text-muted-foreground/50 opacity-0 transition-opacity group-hover:opacity-100 sm:inline-flex"
              title="Drag to reprioritize"
              aria-hidden="true"
            >
              <GripVertical className="size-3.5" />
            </span>

            <span className="status-dot" data-state={dotState} title={p.status} />

            <button
              type="button"
              onClick={() => onOpenProject(p.id)}
              className="min-w-0 flex-1 cursor-pointer text-left"
            >
              <div className="flex items-center gap-2">
                <span
                  className={`truncate text-sm font-medium ${
                    p.status === "done"
                      ? "text-muted-foreground line-through"
                      : "text-foreground"
                  }`}
                >
                  {p.title}
                </span>
                {p.visibility === "private" && (
                  <Lock
                    className="size-3 shrink-0 text-muted-foreground"
                    aria-label="Private"
                  />
                )}
                {p.activeMachineName && isRunning && (
                  <Badge
                    variant="secondary"
                    className="h-4 px-1.5 font-mono text-[10px]"
                  >
                    {p.activeMachineName}
                  </Badge>
                )}
              </div>
              <p className="mt-0.5 truncate text-xs text-muted-foreground">
                {p.latestSummary || p.nextStep || "No updates yet"}
              </p>
            </button>

            <div className="flex shrink-0 items-center gap-0.5 opacity-100 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100">
              {list.length > 1 && p.status === "active" && (
                <>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={`Move ${p.title} up`}
                        disabled={index === 0}
                        onClick={() => void moveRelative(list, index, -1)}
                      >
                        <ArrowUp className="size-3.5" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Move up</TooltipContent>
                  </Tooltip>
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        variant="ghost"
                        size="icon-xs"
                        aria-label={`Move ${p.title} down`}
                        disabled={index === list.length - 1}
                        onClick={() => void moveRelative(list, index, 1)}
                      >
                        <ArrowDown className="size-3.5" />
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent>Move down</TooltipContent>
                  </Tooltip>
                </>
              )}

              {p.status !== "active" && p.status !== "done" && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Start ${p.title}`}
                      onClick={() => void triggerRun(p)}
                    >
                      <Play className="size-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Activate &amp; run</TooltipContent>
                </Tooltip>
              )}
              {p.status === "active" && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Pause ${p.title}`}
                      onClick={() => void setStatus(p, "paused")}
                    >
                      <Pause className="size-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Pause</TooltipContent>
                </Tooltip>
              )}
              {p.status !== "done" && (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Mark ${p.title} done`}
                      onClick={() => void setStatus(p, "done")}
                    >
                      <Check className="size-3.5" />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent>Mark done</TooltipContent>
                </Tooltip>
              )}
            </div>
          </div>
        </Fragment>
      );
    });
  }

  return (
    <div className="mx-auto flex w-full max-w-[680px] flex-col gap-5 px-3 pt-4 pb-16 sm:px-4">
      {/* Scope tabs + Auto-drive badge */}
      <div className="flex items-center justify-between gap-2">
        <Tabs
          value={scope}
          onValueChange={(v) => onScopeChange(v as "all" | "mine" | "org")}
        >
          <TabsList className="h-7">
            <TabsTrigger value="all" className="px-2.5 text-xs">
              All
            </TabsTrigger>
            <TabsTrigger value="mine" className="px-2.5 text-xs">
              Mine
            </TabsTrigger>
            <TabsTrigger value="org" className="px-2.5 text-xs">
              Org
            </TabsTrigger>
          </TabsList>
        </Tabs>

        <Badge variant="outline" className="gap-1.5 font-normal text-muted-foreground">
          <span>Auto-drive</span>
          <span className="font-medium text-foreground capitalize">
            {workspace.settings.defaultAutoDrive}
          </span>
        </Badge>
      </div>

      {/* Clear-style single-line quick capture */}
      <Card className="gap-0 py-0 shadow-xs">
        <form onSubmit={captureIdea}>
          <InputGroup className="h-11 rounded-none border-0 bg-transparent shadow-none has-[[data-slot=input-group-control]:focus-visible]:ring-0 dark:bg-transparent">
            <InputGroupAddon align="inline-start" className="pl-3.5">
              <Plus className="size-4 text-muted-foreground" />
            </InputGroupAddon>
            <InputGroupInput
              aria-label="Capture an idea"
              placeholder={
                workspace.settings.defaultAutoDrive === "aggressive"
                  ? "Capture an idea… (Enter starts auto-drive immediately)"
                  : "Capture an idea… (Enter adds to backlog)"
              }
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              disabled={creating}
              className="h-11 text-sm"
            />
            <InputGroupAddon align="inline-end" className="gap-1 pr-2.5">
              <Tooltip>
                <TooltipTrigger asChild>
                  <InputGroupButton
                    type="button"
                    variant={showOptions ? "secondary" : "ghost"}
                    size="icon-xs"
                    aria-label="Idea options"
                    onClick={() => setShowOptions((v) => !v)}
                  >
                    <SlidersHorizontal className="size-3.5" />
                  </InputGroupButton>
                </TooltipTrigger>
                <TooltipContent>Repo &amp; visibility</TooltipContent>
              </Tooltip>
              {title.trim() && (
                <InputGroupButton
                  type="submit"
                  variant="default"
                  size="xs"
                  disabled={creating}
                >
                  {creating ? "Adding…" : "Add"}
                </InputGroupButton>
              )}
            </InputGroupAddon>
          </InputGroup>

          <Collapsible open={showOptions} onOpenChange={setShowOptions}>
            <CollapsibleContent>
              <Separator />
              <div className="flex flex-wrap items-center gap-2 bg-muted/40 px-3.5 py-2.5">
                <Input
                  aria-label="Repository URL (optional)"
                  placeholder="Git repo URL or local path (optional)"
                  value={repoUrl}
                  onChange={(e) => setRepoUrl(e.target.value)}
                  className="h-7 min-w-[200px] flex-1 bg-background font-mono text-xs"
                />
                <Select
                  value={visibility}
                  onValueChange={(v) => setVisibility(v as Visibility)}
                >
                  <SelectTrigger
                    aria-label="Visibility"
                    size="sm"
                    className="w-28 bg-background text-xs"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="org">Org</SelectItem>
                      <SelectItem value="private">Private</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
            </CollapsibleContent>
          </Collapsible>
        </form>
      </Card>

      {/* Group 1: Needs You */}
      {needsYou.length > 0 && (
        <section aria-label="Needs you" className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Needs you · {needsYou.length}
            </h2>
          </div>
          <Card className="gap-0 py-0 ring-foreground/20">
            {renderList(needsYou)}
          </Card>
        </section>
      )}

      {/* Group 2: Active / Auto-driving */}
      <section aria-label="Active projects" className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Active · {active.length}
          </h2>
          {active.length > 1 && (
            <span className="text-[11px] text-muted-foreground">
              Higher = higher resource priority
            </span>
          )}
        </div>
        {active.length > 0 ? (
          <Card className="gap-0 py-0">{renderList(active, true)}</Card>
        ) : (
          <Empty className="border bg-card/50 py-8">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <Inbox className="size-4" />
              </EmptyMedia>
              <EmptyTitle>No active projects</EmptyTitle>
              <EmptyDescription>
                Type an idea above to start pushing it forward.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
      </section>

      {/* Group 3: Ideas / Paused */}
      {backlog.length > 0 && (
        <section aria-label="Ideas and paused" className="flex flex-col gap-1.5">
          <h2 className="px-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Ideas &amp; Paused · {backlog.length}
          </h2>
          <Card className="gap-0 py-0">{renderList(backlog)}</Card>
        </section>
      )}

      {/* Group 4: Done (collapsed by default) */}
      {done.length > 0 && (
        <section aria-label="Completed projects" className="flex flex-col gap-1.5">
          <Collapsible open={showDone} onOpenChange={setShowDone}>
            <CollapsibleTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="h-6 px-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground"
              >
                {showDone ? (
                  <ChevronDown data-icon="inline-start" className="size-3.5" />
                ) : (
                  <ChevronRight data-icon="inline-start" className="size-3.5" />
                )}
                Done · {done.length}
              </Button>
            </CollapsibleTrigger>
            <CollapsibleContent className="mt-1.5">
              <Card className="gap-0 py-0">{renderList(done)}</Card>
            </CollapsibleContent>
          </Collapsible>
        </section>
      )}
    </div>
  );
}
