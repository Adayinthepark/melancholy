import { EventEmitter } from "node:events";

export interface LiveUpdateEvent {
  topic: "workspace" | "resources" | "project";
  projectId?: string;
  reason: string;
  at: number;
}

class LiveBus extends EventEmitter {
  emitUpdate(event: Omit<LiveUpdateEvent, "at">) {
    this.emit("update", { ...event, at: Date.now() } satisfies LiveUpdateEvent);
  }
}

export const liveBus = new LiveBus();
liveBus.setMaxListeners(200);
