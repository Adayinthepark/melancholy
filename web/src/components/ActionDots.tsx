import { ChevronRight } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "./ui/dialog";
import type { TimelineEvent } from "@shared/types";

export function ActionDots({ events }: { events: TimelineEvent[] }) {
  if (!events.length) return null;
  const states = events.map((e) => e.activity?.status || "unknown");
  const summary = `${events.length} ${events.length === 1 ? "action" : "actions"}`;

  return (
    <div className="my-1">
      <Dialog>
        <DialogTrigger asChild>
          <button
            type="button"
            className="action-dots-btn"
            aria-label={`Open action details — ${summary}`}
            title={summary}
          >
            <span className="action-dots-row" aria-hidden="true">
              {events.map((e, i) => (
                <span key={e.id} className="status-dot" data-state={states[i]} />
              ))}
            </span>
          </button>
        </DialogTrigger>
        <DialogContent className="max-w-lg max-h-[75vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Action details</DialogTitle>
            <DialogDescription>
              {events.length} {events.length === 1 ? "step" : "steps"} in execution order.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2 mt-2">
            {events.map((e) => (
              <details
                key={e.id}
                className="rounded-lg border border-[var(--rule)] bg-[var(--surface-subtle)] px-3 py-2 text-[13px]"
              >
                <summary className="flex cursor-pointer items-center gap-2 list-none">
                  <ChevronRight className="size-3.5 text-[var(--ink-muted)] shrink-0" />
                  <span className="status-dot" data-state={e.activity?.status || "unknown"} />
                  <span className="font-medium truncate flex-1">
                    {e.activity?.title || e.text}
                  </span>
                  <span className="text-[11px] text-[var(--ink-muted)]">
                    {e.activity?.status || "unknown"}
                  </span>
                </summary>
                {e.activity?.detail && (
                  <pre className="mt-2 whitespace-pre-wrap break-words text-[12px] text-[var(--ink-muted)] font-mono">
                    {e.activity.detail}
                  </pre>
                )}
              </details>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
