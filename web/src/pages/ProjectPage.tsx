import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowLeft,
  ArrowUp,
  Check,
  ChevronRight,
  Download,
  ExternalLink,
  FileText,
  MessageSquare,
  Paperclip,
  Play,
  SlidersHorizontal,
  Square,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { ActionDots } from "@/components/ActionDots";
import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentDescription,
  AttachmentMedia,
  AttachmentTitle,
} from "@/components/ui/attachment";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
  InputGroupTextarea,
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
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { api, del, patch, post } from "@/lib/api";
import type {
  AutoDriveMode,
  CodingAgentName,
  ExecutionKind,
  ProjectDetailSnapshot,
  ProjectStatus,
  TimelineEvent,
  Visibility,
} from "@shared/types";

type TimelineGroup =
  | { kind: "activities"; events: TimelineEvent[] }
  | { kind: "single"; event: TimelineEvent };

const ANY_AGENT = "__any__";

function groupTimeline(events: TimelineEvent[]): TimelineGroup[] {
  const out: TimelineGroup[] = [];
  for (const ev of events) {
    if (ev.kind === "activity") {
      const prev = out[out.length - 1];
      if (prev && prev.kind === "activities") prev.events.push(ev);
      else out.push({ kind: "activities", events: [ev] });
    } else {
      out.push({ kind: "single", event: ev });
    }
  }
  return out;
}

export function ProjectPage({
  projectId,
  revision,
  onBack,
  onWorkspaceRefresh,
}: {
  projectId: string;
  revision: number;
  onBack: () => void;
  onWorkspaceRefresh: () => Promise<void>;
}) {
  const [detail, setDetail] = useState<ProjectDetailSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [customAnswers, setCustomAnswers] = useState<Record<string, string>>(
    {},
  );
  const [briefOpen, setBriefOpen] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [briefDraft, setBriefDraft] = useState("");
  const [repoDraft, setRepoDraft] = useState("");
  const [titleDraft, setTitleDraft] = useState("");
  const [autoDraft, setAutoDraft] = useState<AutoDriveMode>("inherit");
  const [execDraft, setExecDraft] = useState<ExecutionKind>("auto");
  const [agentDraft, setAgentDraft] = useState<string>(ANY_AGENT);
  const [budgetDraft, setBudgetDraft] = useState("");
  const [visDraft, setVisDraft] = useState<Visibility>("org");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    try {
      const data = await api<ProjectDetailSnapshot>(`/projects/${projectId}`);
      setDetail(data);
      setBriefDraft(data.meta.brief);
      setRepoDraft(data.meta.repoUrl || "");
      setTitleDraft(data.meta.title);
      setAutoDraft(data.meta.autoDrive);
      setExecDraft(data.meta.executionKind);
      setAgentDraft(data.meta.preferredAgent || ANY_AGENT);
      setBudgetDraft(
        data.meta.dailyTokenLimit > 0 ? String(data.meta.dailyTokenLimit) : "",
      );
      setVisDraft(data.meta.visibility);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Could not load project",
      );
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    void load();
  }, [load, revision]);

  async function sendMessage(e: React.FormEvent) {
    e.preventDefault();
    if (!draft.trim() || sending) return;
    setSending(true);
    try {
      await post(`/projects/${projectId}/messages`, { text: draft.trim() });
      setDraft("");
      await load();
      await onWorkspaceRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to send");
    } finally {
      setSending(false);
    }
  }

  async function answerApproval(approvalId: string, answer: string) {
    if (!answer.trim()) return;
    try {
      await post(`/projects/${projectId}/approvals/${approvalId}`, {
        answer: answer.trim(),
      });
      setCustomAnswers((prev) => ({ ...prev, [approvalId]: "" }));
      await load();
      await onWorkspaceRefresh();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Could not submit answer",
      );
    }
  }

  async function saveContext(e: React.FormEvent) {
    e.preventDefault();
    try {
      const parsedBudget = budgetDraft.trim() ? Number(budgetDraft) : 0;
      await patch(`/projects/${projectId}`, {
        title: titleDraft.trim(),
        brief: briefDraft,
        repoUrl: repoDraft.trim() || null,
        autoDrive: autoDraft,
        executionKind: execDraft,
        preferredAgent: (agentDraft === ANY_AGENT
          ? null
          : agentDraft) as CodingAgentName | null,
        dailyTokenLimit:
          Number.isFinite(parsedBudget) && parsedBudget > 0
            ? Math.floor(parsedBudget)
            : 0,
        visibility: visDraft,
      });
      toast.success("Project context saved.");
      setContextOpen(false);
      await load();
      await onWorkspaceRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Save failed");
    }
  }

  async function updateStatus(status: ProjectStatus) {
    try {
      await patch(`/projects/${projectId}`, { status });
      await load();
      await onWorkspaceRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Status update failed");
    }
  }

  async function runNow() {
    try {
      await post(`/projects/${projectId}/run`);
      await load();
      await onWorkspaceRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not start run");
    }
  }

  async function stopRun() {
    try {
      await post(`/projects/${projectId}/stop`);
      await load();
      await onWorkspaceRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Stop failed");
    }
  }

  async function uploadFile(file: File) {
    const form = new FormData();
    form.append("file", file);
    try {
      await api(`/projects/${projectId}/files`, { method: "POST", body: form });
      await load();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Upload failed");
    }
  }

  async function removeProject() {
    try {
      await del(`/projects/${projectId}`);
      await onWorkspaceRefresh();
      onBack();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Delete failed");
    }
  }

  if (loading || !detail) {
    return (
      <div className="mx-auto flex w-full max-w-[740px] flex-col gap-4 px-3 py-6 sm:px-4">
        <div className="flex items-center gap-3">
          <Skeleton className="size-7 rounded-lg" />
          <div className="flex flex-1 flex-col gap-1.5">
            <Skeleton className="h-4 w-48" />
            <Skeleton className="h-3 w-72" />
          </div>
        </div>
        <Skeleton className="h-12 w-full rounded-xl" />
        <Skeleton className="h-28 w-full rounded-xl" />
      </div>
    );
  }

  const { meta, events } = detail;
  const groups = groupTimeline(events);
  const isRunning = meta.activeRunState === "running";

  return (
    <div className="mx-auto flex h-[calc(100vh-52px)] w-full max-w-[740px] flex-col px-3 sm:px-4">
      {/* Compact Project Header */}
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b py-3 sm:flex-nowrap">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Back to list"
          onClick={onBack}
        >
          <ArrowLeft className="size-4" />
        </Button>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span
              className="status-dot"
              data-state={isRunning ? "running" : meta.status}
            />
            <h1 className="truncate text-[15px] font-semibold tracking-tight">
              {meta.title}
            </h1>
          </div>
          <p className="truncate text-xs text-muted-foreground">
            {meta.latestSummary || meta.nextStep || "Ready"}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Select
            value={meta.status}
            onValueChange={(v) => void updateStatus(v as ProjectStatus)}
          >
            <SelectTrigger
              aria-label="Project status"
              size="sm"
              className="w-[112px] bg-card text-xs"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="needs_you">Needs you</SelectItem>
                <SelectItem value="idea">Idea</SelectItem>
                <SelectItem value="paused">Paused</SelectItem>
                <SelectItem value="done">Done</SelectItem>
              </SelectGroup>
            </SelectContent>
          </Select>

          {isRunning ? (
            <Button variant="outline" size="sm" onClick={() => void stopRun()}>
              <Square data-icon="inline-start" className="size-3" />
              Stop
            </Button>
          ) : (
            <Button variant="outline" size="sm" onClick={() => void runNow()}>
              <Play data-icon="inline-start" className="size-3" />
              Run step
            </Button>
          )}

          <Sheet open={contextOpen} onOpenChange={setContextOpen}>
            <Tooltip>
              <TooltipTrigger asChild>
                <SheetTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="Project context"
                  >
                    <SlidersHorizontal className="size-4" />
                  </Button>
                </SheetTrigger>
              </TooltipTrigger>
              <TooltipContent>Project context</TooltipContent>
            </Tooltip>

            <SheetContent className="gap-0 overflow-y-auto sm:max-w-md">
              <SheetHeader className="border-b">
                <SheetTitle>Project context</SheetTitle>
                <SheetDescription>
                  Living brief, repository binding, execution preference, and
                  daily budget cap.
                </SheetDescription>
              </SheetHeader>

              <form
                onSubmit={saveContext}
                className="flex flex-1 flex-col justify-between"
              >
                <div className="p-4">
                  <FieldGroup className="gap-4">
                    <Field>
                      <FieldLabel htmlFor="ctx-title">Title</FieldLabel>
                      <Input
                        id="ctx-title"
                        value={titleDraft}
                        onChange={(e) => setTitleDraft(e.target.value)}
                      />
                    </Field>

                    <Field>
                      <FieldLabel htmlFor="ctx-brief">
                        Living Brief (Markdown)
                      </FieldLabel>
                      <Textarea
                        id="ctx-brief"
                        rows={7}
                        value={briefDraft}
                        onChange={(e) => setBriefDraft(e.target.value)}
                        placeholder="Goal, constraints, milestones…"
                      />
                    </Field>

                    <Field>
                      <FieldLabel htmlFor="ctx-repo">
                        Git Repository URL or Path
                      </FieldLabel>
                      <Input
                        id="ctx-repo"
                        className="font-mono text-xs"
                        value={repoDraft}
                        onChange={(e) => setRepoDraft(e.target.value)}
                        placeholder="https://github.com/org/repo.git"
                      />
                    </Field>

                    <div className="grid grid-cols-2 gap-3">
                      <Field>
                        <FieldLabel htmlFor="ctx-autodrive">
                          Auto-drive
                        </FieldLabel>
                        <Select
                          value={autoDraft}
                          onValueChange={(v) =>
                            setAutoDraft(v as AutoDriveMode)
                          }
                        >
                          <SelectTrigger id="ctx-autodrive" className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              <SelectItem value="inherit">
                                Inherit workspace
                              </SelectItem>
                              <SelectItem value="aggressive">
                                Aggressive
                              </SelectItem>
                              <SelectItem value="conservative">
                                Conservative
                              </SelectItem>
                              <SelectItem value="off">Off</SelectItem>
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      </Field>

                      <Field>
                        <FieldLabel htmlFor="ctx-execution">
                          Execution
                        </FieldLabel>
                        <Select
                          value={execDraft}
                          onValueChange={(v) =>
                            setExecDraft(v as ExecutionKind)
                          }
                        >
                          <SelectTrigger id="ctx-execution" className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              <SelectItem value="auto">Auto</SelectItem>
                              <SelectItem value="lightweight">
                                Built-in server (Pi)
                              </SelectItem>
                              <SelectItem value="machine">
                                Coding machine
                              </SelectItem>
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      </Field>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <Field>
                        <FieldLabel htmlFor="ctx-agent">
                          Preferred Agent
                        </FieldLabel>
                        <Select
                          value={agentDraft}
                          onValueChange={setAgentDraft}
                        >
                          <SelectTrigger id="ctx-agent" className="w-full">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectGroup>
                              <SelectItem value={ANY_AGENT}>
                                Any available
                              </SelectItem>
                              <SelectItem value="claude">
                                Claude Code
                              </SelectItem>
                              <SelectItem value="codex">Codex</SelectItem>
                              <SelectItem value="opencode">OpenCode</SelectItem>
                              <SelectItem value="amp">Amp</SelectItem>
                              <SelectItem value="pi">Pi</SelectItem>
                            </SelectGroup>
                          </SelectContent>
                        </Select>
                      </Field>

                      <Field>
                        <FieldLabel htmlFor="ctx-budget">
                          Task token limit
                        </FieldLabel>
                        <Input
                          id="ctx-budget"
                          type="number"
                          min={0}
                          step={10000}
                          placeholder="Unlimited"
                          value={budgetDraft}
                          onChange={(e) => setBudgetDraft(e.target.value)}
                        />
                      </Field>
                    </div>

                    <Field>
                      <FieldLabel htmlFor="ctx-visibility">
                        Visibility
                      </FieldLabel>
                      <Select
                        value={visDraft}
                        onValueChange={(v) => setVisDraft(v as Visibility)}
                      >
                        <SelectTrigger id="ctx-visibility" className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            <SelectItem value="org">Org shared</SelectItem>
                            <SelectItem value="private">
                              Private to me
                            </SelectItem>
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    </Field>
                  </FieldGroup>
                </div>

                <SheetFooter className="flex-row items-center justify-between border-t bg-muted/40">
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    onClick={() => void removeProject()}
                  >
                    <Trash2 data-icon="inline-start" className="size-3.5" />
                    Delete
                  </Button>
                  <Button type="submit" size="sm">
                    Save context
                  </Button>
                </SheetFooter>
              </form>
            </SheetContent>
          </Sheet>
        </div>
      </div>

      {/* Collapsible Living Brief Strip */}
      {meta.brief.trim() && (
        <Card size="sm" className="mt-3 shrink-0 gap-0 py-0">
          <Collapsible open={briefOpen} onOpenChange={setBriefOpen}>
            <CollapsibleTrigger asChild>
              <button
                type="button"
                className="flex w-full cursor-pointer items-center gap-2 px-3.5 py-2.5 text-left text-xs font-medium text-muted-foreground transition-colors hover:bg-muted/40 hover:text-foreground"
              >
                <ChevronRight
                  className={`size-3.5 shrink-0 transition-transform ${
                    briefOpen ? "rotate-90" : ""
                  }`}
                />
                <span>Living Brief</span>
                {meta.repoUrl && (
                  <Badge
                    variant="secondary"
                    className="ml-auto max-w-[260px] truncate font-mono text-[11px]"
                  >
                    {meta.repoUrl}
                  </Badge>
                )}
              </button>
            </CollapsibleTrigger>
            <CollapsibleContent>
              <Separator />
              <div className="prose-melancholy px-3.5 py-3 text-sm">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>
                  {meta.brief}
                </ReactMarkdown>
              </div>
            </CollapsibleContent>
          </Collapsible>
        </Card>
      )}

      {/* Chronological Timeline */}
      <div className="min-h-0 flex-1 overflow-y-auto py-4">
        <div className="flex min-h-full flex-col gap-3 px-0.5">
        {groups.length === 0 && (
          <Empty className="my-auto border bg-card/50 py-8">
            <EmptyHeader>
              <EmptyMedia variant="icon">
                <MessageSquare className="size-4" />
              </EmptyMedia>
              <EmptyTitle>No steps yet</EmptyTitle>
              <EmptyDescription>
                Send a nudge below or click Run step to start making progress.
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}

        {groups.map((g, idx) => {
          if (g.kind === "activities") {
            return <ActionDots key={`act-${idx}`} events={g.events} />;
          }
          const ev = g.event;

          if (ev.kind === "approval" && ev.approval) {
            const a = ev.approval;
            const pending = a.state === "pending";
            return (
              <Card
                key={ev.id}
                size="sm"
                className={`shrink-0 ${
                  pending
                    ? "ring-foreground/25"
                    : "bg-muted/40 opacity-80"
                }`}
              >
                <CardHeader className="gap-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <span
                        className="status-dot"
                        data-state={pending ? "needs_you" : "succeeded"}
                      />
                      <span className="font-medium text-foreground">
                        {a.kind === "permission"
                          ? "Permission requested"
                          : "Decision needed"}
                      </span>
                    </div>
                    <Badge variant={pending ? "outline" : "secondary"}>
                      {pending ? "Pending" : "Resolved"}
                    </Badge>
                  </div>
                  <CardTitle className="text-sm font-medium">
                    {a.prompt}
                  </CardTitle>
                </CardHeader>

                <CardContent className="flex flex-col gap-3">
                  {a.detail && (
                    <pre className="whitespace-pre-wrap break-words rounded-lg border bg-muted/60 p-2.5 font-mono text-xs text-muted-foreground">
                      {a.detail}
                    </pre>
                  )}

                  {pending ? (
                    <div className="flex flex-col gap-2.5">
                      {a.options && a.options.length > 0 && (
                        <div className="flex flex-wrap gap-1.5">
                          {a.options.map((opt) => (
                            <Button
                              key={opt.id}
                              size="sm"
                              variant="outline"
                              onClick={() =>
                                void answerApproval(a.approvalId, opt.label)
                              }
                            >
                              {opt.label}
                            </Button>
                          ))}
                        </div>
                      )}
                      {a.allowFreeText !== false && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            void answerApproval(
                              a.approvalId,
                              customAnswers[a.approvalId] || "",
                            );
                          }}
                        >
                          <InputGroup className="bg-background">
                            <InputGroupInput
                              placeholder="Or write a custom direction…"
                              value={customAnswers[a.approvalId] || ""}
                              onChange={(e) =>
                                setCustomAnswers((prev) => ({
                                  ...prev,
                                  [a.approvalId]: e.target.value,
                                }))
                              }
                            />
                            <InputGroupAddon align="inline-end">
                              <InputGroupButton
                                type="submit"
                                variant="default"
                                size="xs"
                              >
                                Answer
                              </InputGroupButton>
                            </InputGroupAddon>
                          </InputGroup>
                        </form>
                      )}
                    </div>
                  ) : (
                    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Check className="size-3.5" />
                      <span>
                        Answered by {a.answeredBy || "member"}:{" "}
                        <strong className="font-medium text-foreground">
                          {a.answer}
                        </strong>
                      </span>
                    </p>
                  )}
                </CardContent>
              </Card>
            );
          }

          if (ev.kind === "artifact" && ev.artifact) {
            const art = ev.artifact;
            const fileUrl = art.fileId ? `/api/files/${art.fileId}` : art.url;
            return (
              <div key={ev.id} className="flex flex-col gap-2">
                {art.kind === "image" && fileUrl && (
                  <Card size="sm" className="overflow-hidden py-0">
                    <img
                      src={`${fileUrl}?preview=1`}
                      alt={art.name}
                      className="max-h-72 w-full object-contain bg-muted/30"
                      loading="lazy"
                    />
                  </Card>
                )}
                {art.kind === "video" && fileUrl && (
                  <Card size="sm" className="overflow-hidden py-0">
                    <video
                      src={`${fileUrl}?preview=1`}
                      controls
                      className="max-h-80 w-full bg-black"
                    />
                  </Card>
                )}
                <Attachment className="w-full">
                  <AttachmentMedia>
                    {art.kind === "markdown" ? (
                      <FileText className="size-4" />
                    ) : (
                      <Download className="size-4" />
                    )}
                  </AttachmentMedia>
                  <AttachmentContent>
                    <AttachmentTitle>{art.name}</AttachmentTitle>
                    <AttachmentDescription>
                      {art.mimeType || art.kind}
                    </AttachmentDescription>
                  </AttachmentContent>
                  {fileUrl && (
                    <AttachmentActions>
                      <AttachmentAction asChild aria-label={`Open ${art.name}`}>
                        <a
                          href={fileUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                        >
                          <ExternalLink className="size-3.5" />
                        </a>
                      </AttachmentAction>
                    </AttachmentActions>
                  )}
                </Attachment>
              </div>
            );
          }

          return (
            <div key={ev.id} className="flex flex-col gap-1 px-1 py-1">
              <div className="flex items-baseline gap-2">
                <span className="text-xs font-semibold text-foreground">
                  {ev.authorName}
                </span>
                <span className="text-[11px] text-muted-foreground">
                  {new Date(ev.createdAt).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              </div>
              <div className="prose-melancholy text-sm text-foreground">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>
                  {ev.text}
                </ReactMarkdown>
              </div>
            </div>
          );
        })}
        </div>
      </div>

      {/* Floating Bottom Composer */}
      <Card className="mb-4 shrink-0 gap-0 py-0 shadow-xs">
        <form onSubmit={sendMessage}>
          <input
            ref={fileInputRef}
            type="file"
            className="sr-only"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void uploadFile(f);
              e.target.value = "";
            }}
          />
          <InputGroup className="rounded-none border-0 bg-transparent shadow-none has-[[data-slot=input-group-control]:focus-visible]:ring-0 dark:bg-transparent">
            <InputGroupTextarea
              aria-label="Steer project"
              rows={1}
              placeholder="Steer, add context, or reply…"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (
                  e.key === "Enter" &&
                  !e.shiftKey &&
                  !e.nativeEvent.isComposing
                ) {
                  e.preventDefault();
                  void sendMessage(e);
                }
              }}
              className="max-h-36 min-h-10 px-3.5 py-2.5 text-sm"
            />
            <InputGroupAddon
              align="block-end"
              className="justify-between px-2.5 pb-2 pt-0"
            >
              <Tooltip>
                <TooltipTrigger asChild>
                  <InputGroupButton
                    type="button"
                    variant="ghost"
                    size="icon-xs"
                    aria-label="Attach file"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Paperclip className="size-4" />
                  </InputGroupButton>
                </TooltipTrigger>
                <TooltipContent>Attach file</TooltipContent>
              </Tooltip>

              <InputGroupButton
                type="submit"
                variant="default"
                size="icon-xs"
                aria-label="Send"
                disabled={!draft.trim() || sending}
                className="rounded-full"
              >
                <ArrowUp className="size-3.5" />
              </InputGroupButton>
            </InputGroupAddon>
          </InputGroup>
        </form>
      </Card>
    </div>
  );
}
