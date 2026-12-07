import { ChevronRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { TimelineEvent } from "@shared/types";

export function ActionDots({ events }: { events: TimelineEvent[] }) {
  if (!events.length) return null;
  const states = events.map((e) => e.activity?.status || "unknown");
  const summary = `${events.length} ${events.length === 1 ? "action" : "actions"}`;

  return (
    <div className="my-0.5">
      <Dialog>
        <Tooltip>
          <TooltipTrigger asChild>
            <DialogTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="xs"
                className="action-dots-btn h-6 rounded-md px-1.5"
                aria-label={`Open action details — ${summary}`}
              >
                <span className="action-dots-row" aria-hidden="true">
                  {events.map((e, i) => (
                    <span
                      key={e.id}
                      className="status-dot"
                      data-state={states[i]}
                    />
                  ))}
                </span>
              </Button>
            </DialogTrigger>
          </TooltipTrigger>
          <TooltipContent side="right">{summary}</TooltipContent>
        </Tooltip>

        <DialogContent className="max-h-[75vh] overflow-y-auto sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Action details</DialogTitle>
            <DialogDescription>
              {events.length} {events.length === 1 ? "step" : "steps"} in
              execution order.
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            {events.map((e) => {
              const status = e.activity?.status || "unknown";
              return (
                <Collapsible
                  key={e.id}
                  className="group/step rounded-lg border bg-muted/40"
                >
                  <CollapsibleTrigger asChild>
                    <button
                      type="button"
                      className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm transition-colors hover:bg-muted/70 rounded-lg cursor-pointer"
                    >
                      <ChevronRight className="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-[state=open]/step:rotate-90" />
                      <span className="status-dot" data-state={status} />
                      <span className="min-w-0 flex-1 truncate font-medium">
                        {e.activity?.title || e.text}
                      </span>
                      <Badge
                        variant={status === "failed" ? "destructive" : "secondary"}
                        className="font-mono text-[11px]"
                      >
                        {status}
                      </Badge>
                    </button>
                  </CollapsibleTrigger>
                  {e.activity?.detail && (
                    <CollapsibleContent className="border-t px-3 py-2">
                      <pre className="whitespace-pre-wrap break-words font-mono text-xs text-muted-foreground">
                        {e.activity.detail}
                      </pre>
                    </CollapsibleContent>
                  )}
                </Collapsible>
              );
            })}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
