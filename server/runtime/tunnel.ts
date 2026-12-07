import crypto from "node:crypto";
import type { WebSocket } from "ws";

interface PendingHttp {
  resolve: (res: Response) => void;
  reject: (err: Error) => void;
  controller?: ReadableStreamDefaultController<Uint8Array>;
  started: boolean;
  timer: ReturnType<typeof setTimeout>;
}

interface PendingRpc {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

interface ConnectedMachine {
  machineId: string;
  ws: WebSocket;
  httpPending: Map<string, PendingHttp>;
  rpcPending: Map<string, PendingRpc>;
}

const connected = new Map<string, ConnectedMachine>();

export function isMachineConnected(machineId: string): boolean {
  const entry = connected.get(machineId);
  return !!entry && entry.ws.readyState === 1;
}

export function attachMachineSocket(
  machineId: string,
  ws: WebSocket,
  onHeartbeat?: (payload: Record<string, unknown>) => void,
  onDisconnect?: () => void,
) {
  const existing = connected.get(machineId);
  if (existing && existing.ws !== ws) {
    try {
      existing.ws.close(4001, "Replaced by newer connection");
    } catch {
      /* ignore */
    }
    failAllPending(existing, new Error("Machine reconnected"));
  }

  const entry: ConnectedMachine = {
    machineId,
    ws,
    httpPending: new Map(),
    rpcPending: new Map(),
  };
  connected.set(machineId, entry);

  ws.on("message", (raw) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(String(raw)) as Record<string, unknown>;
    } catch {
      return;
    }
    const type = String(msg.type || "");
    if (type === "heartbeat") {
      onHeartbeat?.(msg);
      return;
    }
    if (type === "rpc-res") {
      const id = String(msg.id || "");
      const pending = entry.rpcPending.get(id);
      if (!pending) return;
      clearTimeout(pending.timer);
      entry.rpcPending.delete(id);
      if (msg.error) pending.reject(new Error(String(msg.error)));
      else pending.resolve(msg.result);
      return;
    }
    if (type === "tunnel-res-head") {
      const id = String(msg.id || "");
      const pending = entry.httpPending.get(id);
      if (!pending || pending.started) return;
      pending.started = true;
      clearTimeout(pending.timer);
      const status = Number(msg.status || 200);
      const headers = new Headers((msg.headers as Record<string, string>) || {});
      const stream = new ReadableStream<Uint8Array>({
        start(controller) {
          pending.controller = controller;
        },
        cancel() {
          entry.httpPending.delete(id);
          if (entry.ws.readyState === 1) {
            entry.ws.send(JSON.stringify({ type: "tunnel-abort", id }));
          }
        },
      });
      pending.resolve(new Response(stream, { status, headers }));
      return;
    }
    if (type === "tunnel-res-chunk") {
      const id = String(msg.id || "");
      const pending = entry.httpPending.get(id);
      if (!pending?.controller) return;
      const chunk = Buffer.from(String(msg.data || ""), "base64");
      try {
        pending.controller.enqueue(new Uint8Array(chunk));
      } catch {
        /* stream closed */
      }
      return;
    }
    if (type === "tunnel-res-end") {
      const id = String(msg.id || "");
      const pending = entry.httpPending.get(id);
      if (!pending) return;
      clearTimeout(pending.timer);
      entry.httpPending.delete(id);
      if (pending.controller) {
        try {
          pending.controller.close();
        } catch {
          /* already closed */
        }
      } else if (!pending.started) {
        pending.resolve(new Response(null, { status: 204 }));
      }
      return;
    }
    if (type === "tunnel-res-error") {
      const id = String(msg.id || "");
      const pending = entry.httpPending.get(id);
      if (!pending) return;
      clearTimeout(pending.timer);
      entry.httpPending.delete(id);
      const err = new Error(String(msg.error || "Tunnel request failed"));
      if (pending.controller) {
        try {
          pending.controller.error(err);
        } catch {
          /* ignore */
        }
      } else if (!pending.started) {
        pending.reject(err);
      }
    }
  });

  ws.on("close", () => {
    if (connected.get(machineId) === entry) {
      connected.delete(machineId);
      failAllPending(entry, new Error("Machine disconnected"));
      onDisconnect?.();
    }
  });

  ws.on("error", () => {
    /* handled by close */
  });
}

function failAllPending(entry: ConnectedMachine, err: Error) {
  for (const [, p] of entry.httpPending) {
    clearTimeout(p.timer);
    if (p.controller) {
      try {
        p.controller.error(err);
      } catch {
        /* ignore */
      }
    } else if (!p.started) {
      p.reject(err);
    }
  }
  entry.httpPending.clear();
  for (const [, p] of entry.rpcPending) {
    clearTimeout(p.timer);
    p.reject(err);
  }
  entry.rpcPending.clear();
}

export async function callMachineRpc<T = unknown>(
  machineId: string,
  method: string,
  params: Record<string, unknown> = {},
  timeoutMs = 30_000,
): Promise<T> {
  const entry = connected.get(machineId);
  if (!entry || entry.ws.readyState !== 1) {
    throw new Error(`Machine ${machineId} is offline.`);
  }
  const id = crypto.randomUUID();
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      entry.rpcPending.delete(id);
      reject(new Error(`RPC ${method} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    entry.rpcPending.set(id, {
      resolve: (v) => resolve(v as T),
      reject,
      timer,
    });
    entry.ws.send(JSON.stringify({ type: "rpc-req", id, method, params }));
  });
}

export function createTunnelFetch(machineId: string): typeof fetch {
  return async (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
    const entry = connected.get(machineId);
    if (!entry || entry.ws.readyState !== 1) {
      throw new Error(`Machine ${machineId} is offline.`);
    }

    const req = input instanceof Request ? input : new Request(input, init);
    const url = new URL(req.url);
    const pathAndQuery = url.pathname + url.search;
    const headers: Record<string, string> = {};
    req.headers.forEach((v, k) => {
      headers[k] = v;
    });
    const bodyBuf =
      req.method === "GET" || req.method === "HEAD"
        ? undefined
        : Buffer.from(await req.arrayBuffer()).toString("base64");

    const id = crypto.randomUUID();
    return new Promise<Response>((resolve, reject) => {
      const timer = setTimeout(() => {
        entry.httpPending.delete(id);
        reject(new Error(`Tunnel request to ${pathAndQuery} timed out`));
      }, 60_000);

      entry.httpPending.set(id, {
        resolve,
        reject,
        started: false,
        timer,
      });

      const signal = init?.signal ?? req.signal;
      if (signal) {
        signal.addEventListener(
          "abort",
          () => {
            const p = entry.httpPending.get(id);
            if (!p) return;
            clearTimeout(p.timer);
            entry.httpPending.delete(id);
            if (entry.ws.readyState === 1) {
              entry.ws.send(JSON.stringify({ type: "tunnel-abort", id }));
            }
            if (!p.started) p.reject(new Error("Aborted"));
          },
          { once: true },
        );
      }

      entry.ws.send(
        JSON.stringify({
          type: "tunnel-req",
          id,
          method: req.method,
          path: pathAndQuery,
          headers,
          body: bodyBuf,
        }),
      );
    });
  };
}
