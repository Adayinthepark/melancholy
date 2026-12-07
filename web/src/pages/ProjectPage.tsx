import { useCallback, useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  ArrowLeft,
  ArrowUp,
  Check,
  Download,
  FileText,
  Paperclip,
  Play,
  SlidersHorizontal,
  Square,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { ActionDots } from "@/components/ActionDots";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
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
  const [customAnswers, setCustomAnswers] = useState<Record<string, string>>({});
  const [contextOpen, setContextOpen] = useState(false);
  const [briefDraft, setBriefDraft] = useState("");
  const [repoDraft, setRepoDraft] = useState("");
  const [titleDraft, setTitleDraft] = useState("");
  const [autoDraft, setAutoDraft] = useState<AutoDriveMode>("inherit");
  const [execDraft, setExecDraft] = useState<ExecutionKind>("auto");
  const [agentDraft, setAgentDraft] = useState<string>("");
  const [budgetDraft, setBudgetDraft] = useState("250000");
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
      setAgentDraft(data.meta.preferredAgent || "");
      setBudgetDraft(String(data.meta.dailyTokenLimit));
      setVisDraft(data.meta.visibility);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not load project");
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
      await post(`/projects/${projectId}/approvals/${approvalId}`, { answer: answer.trim() });
      setCustomAnswers((prev) => ({ ...prev, [approvalId]: "" }));
      await load();
      await onWorkspaceRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not submit answer");
    }
  }

  async function saveContext(e: React.FormEvent) {
    e.preventDefault();
    try {
      await patch(`/projects/${projectId}`, {
        title: titleDraft.trim(),
        brief: briefDraft,
        repoUrl: repoDraft.trim() || null,
        autoDrive: autoDraft,
        executionKind: execDraft,
        preferredAgent: (agentDraft || null) as CodingAgentName | null,
        dailyTokenLimit: Number(budgetDraft) || 250_000,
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
      <div className="mx-auto max-w-[740px] px-4 py-10 text-[13px] text-[var(--ink-muted)]">
        Loading project…
      </div>
    );
  }

  const { meta, events } = detail;
  const groups = groupTimeline(events);
  const isRunning = meta.activeRunState === "running";

  return (
    <div className="mx-auto flex h-[calc(100vh-52px)] w-full max-w-[740px] flex-col px-3 sm:px-4">
      {/* Compact Project Header */}
      <div className="flex items-center gap-2 py-3 border-b border-[var(--rule)] shrink-0">
        <Button variant="ghost" size="icon-sm" aria-label="Back to list" onClick={onBack}>
          <ArrowLeft className="size-4" />
        </Button>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <span
              className="status-dot"
              data-state={isRunning ? "running" : meta.status}
            />
            <h1 className="text-[15.5px] font-semibold truncate">{meta.title}</h1>
          </div>
          <p className="text-[12px] text-[var(--ink-muted)] truncate">
            {meta.latestSummary || meta.nextStep || "Ready"}
          </p>
        </div>

        <select
          aria-label="Project status"
          value={meta.status}
          onChange={(e) => void updateStatus(e.target.value as ProjectStatus)}
          className="rounded-lg border border-[var(--rule)] bg-[var(--surface)] px-2 py-1 text-[12px]"
        >
          <option value="active">Active</option>
          <option value="needs_you">Needs you</option>
          <option value="idea">Idea</option>
          <option value="paused">Paused</option>
          <option value="done">Done</option>
        </select>

        {isRunning ? (
          <Button variant="outline" size="xs" onClick={() => void stopRun()}>
            <Square className="size-3" />
            Stop
          </Button>
        ) : (
          <Button variant="outline" size="xs" onClick={() => void runNow()}>
            <Play className="size-3" />
            Run step
          </Button>
        )}

        <Sheet open={contextOpen} onOpenChange={setContextOpen}>
          <SheetTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label="Project context">
              <SlidersHorizontal className="size-4" />
            </Button>
          </SheetTrigger>
          <SheetContent className="overflow-y-auto sm:max-w-md">
            <SheetHeader>
              <SheetTitle>Project context</SheetTitle>
              <SheetDescription>
                Living brief, repository binding, execution preference, and daily budget cap.
              </SheetDescription>
            </SheetHeader>
            <form onSubmit={saveContext} className="space-y-4 mt-4 px-1">
              <div className="space-y-1">
                <label className="text-[12px] text-[var(--ink-muted)]">Title</label>
                <Input value={titleDraft} onChange={(e) => setTitleDraft(e.target.value)} />
              </div>
              <div className="space-y-1">
                <label className="text-[12px] text-[var(--ink-muted)]">Living Brief (Markdown)</label>
                <Textarea
                  rows={8}
                  value={briefDraft}
                  onChange={(e) => setBriefDraft(e.target.value)}
                  placeholder="Goal, constraints, milestones…"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[12px] text-[var(--ink-muted)]">Git Repository URL or Path</label>
                <Input
                  className="font-mono text-[12.5px]"
                  value={repoDraft}
                  onChange={(e) => setRepoDraft(e.target.value)}
                  placeholder="https://github.com/org/repo.git"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[12px] text-[var(--ink-muted)]">Auto-drive</label>
                  <select
                    value={autoDraft}
                    onChange={(e) => setAutoDraft(e.target.value as AutoDriveMode)}
                    className="w-full rounded-md border border-[var(--rule)] bg-[var(--surface)] px-2.5 py-1.5 text-[13px]"
                  >
                    <option value="inherit">Inherit workspace</option>
                    <option value="aggressive">Aggressive</option>
                    <option value="conservative">Conservative</option>
                    <option value="off">Off</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[12px] text-[var(--ink-muted)]">Execution</label>
                  <select
                    value={execDraft}
                    onChange={(e) => setExecDraft(e.target.value as ExecutionKind)}
                    className="w-full rounded-md border border-[var(--rule)] bg-[var(--surface)] px-2.5 py-1.5 text-[13px]"
                  >
                    <option value="auto">Auto</option>
                    <option value="lightweight">2c4g · Pi only</option>
                    <option value="machine">Coding machine</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="text-[12px] text-[var(--ink-muted)]">Preferred Agent</label>
                  <select
                    value={agentDraft}
                    onChange={(e) => setAgentDraft(e.target.value)}
                    className="w-full rounded-md border border-[var(--rule)] bg-[var(--surface)] px-2.5 py-1.5 text-[13px]"
                  >
                    <option value="">Any available</option>
                    <option value="claude">Claude Code</option>
                    <option value="codex">Codex</option>
                    <option value="opencode">OpenCode</option>
                    <option value="amp">Amp</option>
                    <option value="pi">Pi</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[12px] text-[var(--ink-muted)]">Daily token cap</label>
                  <Input
                    type="number"
                    min={10000}
                    step={10000}
                    value={budgetDraft}
                    onChange={(e) => setBudgetDraft(e.target.value)}
                  />
                </div>
              </div>
              <div className="space-y-1">
                <label className="text-[12px] text-[var(--ink-muted)]">Visibility</label>
                <select
                  value={visDraft}
                  onChange={(e) => setVisDraft(e.target.value as Visibility)}
                  className="w-full rounded-md border border-[var(--rule)] bg-[var(--surface)] px-2.5 py-1.5 text-[13px]"
                >
                  <option value="org">Org shared</option>
                  <option value="private">Private to me</option>
                </select>
              </div>
              <div className="flex items-center justify-between pt-3 border-t border-[var(--rule)]">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="text-[var(--destructive)]"
                  onClick={() => void removeProject()}
                >
                  <Trash2 className="size-3.5" />
                  Delete
                </Button>
                <Button type="submit" size="sm">
                  Save context
                </Button>
              </div>
            </form>
          </SheetContent>
        </Sheet>
      </div>

      {/* Collapsible Living Brief Strip */}
      {meta.brief.trim() && (
        <details className="mt-3 rounded-xl border border-[var(--rule)] bg-[var(--surface)] px-3.5 py-2.5 text-[13px] shrink-0">
          <summary className="cursor-pointer font-medium text-[var(--ink-muted)]">
            Living Brief {meta.repoUrl ? `· ${meta.repoUrl}` : ""}
          </summary>
          <div className="prose-melancholy mt-2 pt-2 border-t border-[var(--rule)]">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{meta.brief}</ReactMarkdown>
          </div>
        </details>
      )}

      {/* Chronological Timeline */}
      <div className="flex-1 overflow-y-auto py-4 space-y-3">
        {groups.length === 0 && (
          <p className="text-[13px] text-[var(--ink-muted)] py-6 text-center">
            No steps yet. Send a nudge below or click Run step.
          </p>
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
              <div
                key={ev.id}
                className={`rounded-xl border px-4 py-3 ${
                  pending
                    ? "border-[var(--dot-needs)] bg-[var(--surface)]"
                    : "border-[var(--rule)] bg-[var(--surface-subtle)] opacity-80"
                }`}
              >
                <div className="flex items-center gap-2 text-[12px] text-[var(--ink-muted)] mb-1">
                  <span className="status-dot" data-state={pending ? "needs_you" : "succeeded"} />
                  <span className="font-medium text-[var(--ink)]">
                    {a.kind === "permission" ? "Permission requested" : "Decision needed"}
                  </span>
                </div>
                <p className="text-[14px] font-medium mb-1">{a.prompt}</p>
                {a.detail && (
                  <pre className="text-[12px] font-mono text-[var(--ink-muted)] whitespace-pre-wrap mb-2">
                    {a.detail}
                  </pre>
                )}
                {pending ? (
                  <div className="space-y-2 mt-2.5">
                    {a.options && a.options.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {a.options.map((opt) => (
                          <Button
                            key={opt.id}
                            size="xs"
                            variant="outline"
                            onClick={() => void answerApproval(a.approvalId, opt.label)}
                          >
                            {opt.label}
                          </Button>
                        ))}
                      </div>
                    )}
                    {a.allowFreeText !== false && (
                      <form
                        className="flex gap-1.5"
                        onSubmit={(e) => {
                          e.preventDefault();
                          void answerApproval(a.approvalId, customAnswers[a.approvalId] || "");
                        }}
                      >
                        <Input
                          placeholder="Or write a custom direction…"
                          value={customAnswers[a.approvalId] || ""}
                          onChange={(e) =>
                            setCustomAnswers((prev) => ({
                              ...prev,
                              [a.approvalId]: e.target.value,
                            }))
                          }
                          className="h-8 text-[13px]"
                        />
                        <Button type="submit" size="xs">
                          Answer
                        </Button>
                      </form>
                    )}
                  </div>
                ) : (
                  <p className="text-[12.5px] text-[var(--ink-muted)] flex items-center gap-1.5 mt-1">
                    <Check className="size-3.5" />
                    Answered by {a.answeredBy || "member"}: <strong>{a.answer}</strong>
                  </p>
                )}
              </div>
            );
          }

          if (ev.kind === "artifact" && ev.artifact) {
            const art = ev.artifact;
            const fileUrl = art.fileId ? `/api/files/${art.fileId}` : art.url;
            return (
              <div key={ev.id} className="rounded-xl border border-[var(--rule)] bg-[var(--surface)] p-3">
                {art.kind === "image" && fileUrl && (
                  <img
                    src={`${fileUrl}?preview=1`}
                    alt={art.name}
                    className="max-h-72 rounded-lg mb-2 border border-[var(--rule)]"
                    loading="lazy"
                  />
                )}
                {art.kind === "video" && fileUrl && (
                  <video
                    src={`${fileUrl}?preview=1`}
                    controls
                    className="max-h-80 w-full rounded-lg mb-2 border border-[var(--rule)] bg-black"
                  />
                )}
                <div className="flex items-center justify-between gap-2 text-[13px]">
                  <span className="flex items-center gap-2 min-w-0">
                    {art.kind === "markdown" ? (
                      <FileText className="size-4 text-[var(--ink-muted)] shrink-0" />
                    ) : (
                      <Download className="size-4 text-[var(--ink-muted)] shrink-0" />
                    )}
                    <span className="truncate font-medium">{art.name}</span>
                  </span>
                  {fileUrl && (
                    <a
                      href={fileUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[12px] underline text-[var(--ink-muted)] hover:text-[var(--ink)] shrink-0"
                    >
                      Open
                    </a>
                  )}
                </div>
              </div>
            );
          }

          return (
            <div key={ev.id} className="px-1 py-1">
              <div className="flex items-baseline gap-2 mb-0.5">
                <span className="text-[13px] font-semibold">{ev.authorName}</span>
                <span className="text-[11px] text-[var(--ink-faint)]">
                  {new Date(ev.createdAt).toLocaleTimeString([], {
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </span>
              </div>
              <div className="prose-melancholy text-[14.5px]">
                <ReactMarkdown remarkPlugins={[remarkGfm]}>{ev.text}</ReactMarkdown>
              </div>
            </div>
          );
        })}
      </div>

      {/* Floating Composer */}
      <form
        onSubmit={sendMessage}
        className="mb-4 rounded-2xl border border-[var(--rule)] bg-[var(--surface)] px-3 py-2 shadow-sm shrink-0"
      >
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
        <div className="flex items-end gap-2">
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            aria-label="Attach file"
            onClick={() => fileInputRef.current?.click()}
          >
            <Paperclip className="size-4" />
          </Button>
          <textarea
            aria-label="Steer project"
            rows={1}
            placeholder="Steer, add context, or reply…"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault();
                void sendMessage(e);
              }
            }}
            className="flex-1 resize-none bg-transparent py-1 text-[14.5px] outline-none placeholder:text-[var(--ink-faint)] max-h-36"
          />
          <Button
            type="submit"
            size="icon-sm"
            aria-label="Send"
            disabled={!draft.trim() || sending}
            className="rounded-full"
          >
            <ArrowUp className="size-4" />
          </Button>
        </div>
      </form>
    </div>
  );
}
