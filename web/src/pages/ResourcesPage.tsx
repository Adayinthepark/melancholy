import { useState } from "react";
import { ArrowLeft, Copy, KeyRound, Plus, Server, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { del, patch, post, put } from "@/lib/api";
import type {
  MachineInfo,
  TokenProvider,
  WorkspaceAutoDrive,
  WorkspaceSnapshot,
} from "@shared/types";

export function ResourcesPage({
  workspace,
  onBack,
  onRefresh,
}: {
  workspace: WorkspaceSnapshot;
  onBack: () => void;
  onRefresh: () => Promise<void>;
}) {
  const isOwner = workspace.me.role === "owner";
  const { resources, settings } = workspace;

  // Machine form
  const [machineName, setMachineName] = useState("");
  const [machineSlots, setMachineSlots] = useState("2");
  const [machinePerm, setMachinePerm] = useState<"default" | "auto">("default");
  const [createdMachine, setCreatedMachine] = useState<{
    machine: MachineInfo;
    token: string;
  } | null>(null);

  // Token account form
  const [tokName, setTokName] = useState("");
  const [tokProvider, setTokProvider] = useState<TokenProvider>("openai");
  const [tokKey, setTokKey] = useState("");
  const [tokModel, setTokModel] = useState("gpt-4.1-mini");
  const [tokBaseUrl, setTokBaseUrl] = useState("");
  const [tokLimit, setTokLimit] = useState("1000000");

  // Auto-drive policy form
  const [defaultAuto, setDefaultAuto] = useState<WorkspaceAutoDrive>(settings.defaultAutoDrive);
  const [cooldown, setCooldown] = useState(String(settings.stepCooldownSec));
  const [maxFail, setMaxFail] = useState(String(settings.maxConsecutiveFailures));
  const [globalLimit, setGlobalLimit] = useState(String(settings.globalDailyTokenLimit));

  async function addMachine(e: React.FormEvent) {
    e.preventDefault();
    if (!machineName.trim()) return;
    try {
      const res = await post<{ machine: MachineInfo; token: string }>("/resources/machines", {
        name: machineName.trim(),
        maxSlots: Number(machineSlots) || 2,
        permissionMode: machinePerm,
      });
      setCreatedMachine(res);
      setMachineName("");
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not add machine");
    }
  }

  async function addToken(e: React.FormEvent) {
    e.preventDefault();
    if (!tokName.trim() || !tokKey.trim()) return;
    try {
      await post("/resources/tokens", {
        name: tokName.trim(),
        provider: tokProvider,
        apiKey: tokKey.trim(),
        defaultModel: tokModel.trim() || "gpt-4.1-mini",
        baseUrl: tokBaseUrl.trim() || null,
        dailyTokenLimit: Number(tokLimit) || 1_000_000,
      });
      setTokName("");
      setTokKey("");
      setTokBaseUrl("");
      toast.success("Token account added and encrypted.");
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not add token");
    }
  }

  async function savePolicy(e: React.FormEvent) {
    e.preventDefault();
    try {
      await put("/workspace/settings", {
        defaultAutoDrive: defaultAuto,
        stepCooldownSec: Number(cooldown) || 300,
        maxConsecutiveFailures: Number(maxFail) || 2,
        globalDailyTokenLimit: Number(globalLimit) || 2_000_000,
      });
      toast.success("Auto-drive policy updated.");
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to save policy");
    }
  }

  const origin = typeof window !== "undefined" ? window.location.origin : "https://your-server";

  return (
    <div className="mx-auto w-full max-w-[740px] px-3 sm:px-4 pb-16 pt-3 space-y-6">
      <div className="flex items-center gap-2">
        <Button variant="ghost" size="icon-sm" aria-label="Back to list" onClick={onBack}>
          <ArrowLeft className="size-4" />
        </Button>
        <div>
          <h1 className="text-[17px] font-semibold">AI Resources</h1>
          <p className="text-[12.5px] text-[var(--ink-muted)]">
            Pool machines and token budgets; Auto-Drive allocates them by project rank.
          </p>
        </div>
      </div>

      {/* Summary strip */}
      <div className="grid grid-cols-3 gap-2.5">
        <div className="rounded-xl border border-[var(--rule)] bg-[var(--surface)] px-3.5 py-3">
          <div className="text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">Machines</div>
          <div className="text-[18px] font-semibold mt-0.5">
            {resources.onlineMachines} / {resources.machines.length}
          </div>
          <div className="text-[11.5px] text-[var(--ink-muted)]">
            {resources.usedSlots}/{resources.totalSlots} slots busy
          </div>
        </div>
        <div className="rounded-xl border border-[var(--rule)] bg-[var(--surface)] px-3.5 py-3">
          <div className="text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">Token burn</div>
          <div className="text-[18px] font-semibold mt-0.5">{resources.budgetPercent}%</div>
          <div className="text-[11.5px] text-[var(--ink-muted)] font-mono">
            {resources.usedDailyTokens.toLocaleString()} / {resources.totalDailyTokens.toLocaleString()}
          </div>
        </div>
        <div className="rounded-xl border border-[var(--rule)] bg-[var(--surface)] px-3.5 py-3">
          <div className="text-[11px] uppercase tracking-wider text-[var(--ink-muted)]">Auto-drive</div>
          <div className="text-[18px] font-semibold mt-0.5 capitalize">
            {settings.defaultAutoDrive}
          </div>
          <div className="text-[11.5px] text-[var(--ink-muted)]">
            {settings.stepCooldownSec}s cooldown
          </div>
        </div>
      </div>

      {/* Machines section */}
      <section className="rounded-2xl border border-[var(--rule)] bg-[var(--surface)] p-4 space-y-3">
        <div className="flex items-center gap-2">
          <Server className="size-4 text-[var(--ink-muted)]" />
          <h2 className="text-[14.5px] font-semibold">Machines (sandbox-agent runners)</h2>
        </div>

        {resources.machines.length === 0 ? (
          <p className="text-[13px] text-[var(--ink-muted)]">
            No coding machines connected yet. Lightweight idea research still runs automatically on this 2c4g server.
          </p>
        ) : (
          <div className="divide-y divide-[var(--rule)] border border-[var(--rule)] rounded-xl overflow-hidden">
            {resources.machines.map((m) => (
              <div key={m.id} className="flex items-center justify-between gap-3 px-3 py-2.5 text-[13px]">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span
                      className="status-dot"
                      data-state={m.status === "online" ? "succeeded" : "idle"}
                    />
                    <span className="font-medium">{m.name}</span>
                    <span className="text-[11.5px] font-mono text-[var(--ink-muted)]">
                      {m.activeSlots}/{m.maxSlots} slots · {m.permissionMode}
                    </span>
                  </div>
                  <div className="text-[11.5px] text-[var(--ink-muted)] mt-0.5 font-mono">
                    {m.os} · {m.agents.length ? m.agents.join(", ") : "waiting for heartbeat"}
                  </div>
                </div>
                {isOwner && (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`Remove ${m.name}`}
                    onClick={() =>
                      void del(`/resources/machines/${m.id}`).then(() => onRefresh())
                    }
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                )}
              </div>
            ))}
          </div>
        )}

        {createdMachine && (
          <div className="rounded-xl border border-[var(--rule-strong)] bg-[var(--surface-subtle)] p-3 text-[12.5px] space-y-2">
            <div className="font-medium">
              Connect <strong>{createdMachine.machine.name}</strong> (token shown once):
            </div>
            <pre className="overflow-x-auto rounded-lg bg-[var(--surface)] border border-[var(--rule)] p-2.5 font-mono text-[11.5px]">
              {`export MELANCHOLY_RUNNER_TOKEN="${createdMachine.token}"\nnpx --yes @melancholy/runner --url ${origin} --slots ${createdMachine.machine.maxSlots} --permission ${createdMachine.machine.permissionMode}`}
            </pre>
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                void navigator.clipboard.writeText(
                  `export MELANCHOLY_RUNNER_TOKEN="${createdMachine.token}"\nnode packages/runner/bin.mjs --url ${origin} --slots ${createdMachine.machine.maxSlots} --permission ${createdMachine.machine.permissionMode}`,
                );
                toast.success("Copied command.");
              }}
            >
              <Copy className="size-3" />
              Copy command
            </Button>
          </div>
        )}

        {isOwner && (
          <form onSubmit={addMachine} className="flex flex-wrap items-center gap-2 pt-1">
            <Input
              placeholder="Machine name (e.g. Mac Studio)"
              value={machineName}
              onChange={(e) => setMachineName(e.target.value)}
              className="flex-1 min-w-[160px] h-8 text-[13px]"
            />
            <Input
              type="number"
              min={1}
              max={16}
              value={machineSlots}
              onChange={(e) => setMachineSlots(e.target.value)}
              aria-label="Max concurrent slots"
              className="w-20 h-8 text-[13px]"
              title="Concurrent worktree slots"
            />
            <select
              value={machinePerm}
              onChange={(e) => setMachinePerm(e.target.value as "default" | "auto")}
              className="h-8 rounded-md border border-[var(--rule)] bg-[var(--surface)] px-2 text-[12.5px]"
            >
              <option value="default">Ask approval</option>
              <option value="auto">Auto approve</option>
            </select>
            <Button type="submit" size="xs">
              <Plus className="size-3.5" />
              Add machine
            </Button>
          </form>
        )}
      </section>

      {/* Token Accounts section */}
      <section className="rounded-2xl border border-[var(--rule)] bg-[var(--surface)] p-4 space-y-3">
        <div className="flex items-center gap-2">
          <KeyRound className="size-4 text-[var(--ink-muted)]" />
          <h2 className="text-[14.5px] font-semibold">Tokens & API Accounts</h2>
        </div>

        {resources.tokenAccounts.length === 0 ? (
          <p className="text-[13px] text-[var(--ink-muted)]">
            Add at least one OpenAI, Anthropic, OpenRouter, or DeepSeek key to power live 2c4g Pi research passes.
          </p>
        ) : (
          <div className="divide-y divide-[var(--rule)] border border-[var(--rule)] rounded-xl overflow-hidden">
            {resources.tokenAccounts.map((t) => (
              <div key={t.id} className="flex items-center justify-between gap-3 px-3 py-2.5 text-[13px]">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="status-dot" data-state={t.enabled ? "succeeded" : "idle"} />
                    <span className="font-medium">{t.name}</span>
                    <span className="text-[11.5px] font-mono text-[var(--ink-muted)]">
                      {t.provider} · {t.defaultModel}
                    </span>
                  </div>
                  <div className="text-[11.5px] text-[var(--ink-muted)] font-mono mt-0.5">
                    Today: {t.tokensUsedToday.toLocaleString()} / {t.dailyTokenLimit.toLocaleString()} tokens
                  </div>
                </div>
                {isOwner && (
                  <div className="flex items-center gap-1">
                    <Button
                      variant="ghost"
                      size="xs"
                      onClick={() =>
                        void patch(`/resources/tokens/${t.id}`, { enabled: !t.enabled }).then(() =>
                          onRefresh(),
                        )
                      }
                    >
                      {t.enabled ? "Disable" : "Enable"}
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon-xs"
                      aria-label={`Delete ${t.name}`}
                      onClick={() => void del(`/resources/tokens/${t.id}`).then(() => onRefresh())}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        )}

        {isOwner && (
          <form onSubmit={addToken} className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
            <Input
              placeholder="Account label (e.g. OpenAI Main)"
              value={tokName}
              onChange={(e) => setTokName(e.target.value)}
              className="h-8 text-[13px]"
            />
            <select
              value={tokProvider}
              onChange={(e) => setTokProvider(e.target.value as TokenProvider)}
              className="h-8 rounded-md border border-[var(--rule)] bg-[var(--surface)] px-2 text-[13px]"
            >
              <option value="openai">OpenAI</option>
              <option value="anthropic">Anthropic</option>
              <option value="openrouter">OpenRouter</option>
              <option value="deepseek">DeepSeek</option>
              <option value="custom">Custom OpenAI-compatible</option>
            </select>
            <Input
              type="password"
              placeholder="API Key (AES-GCM encrypted)"
              value={tokKey}
              onChange={(e) => setTokKey(e.target.value)}
              className="h-8 text-[13px]"
            />
            <Input
              placeholder="Default model (e.g. gpt-4.1-mini)"
              value={tokModel}
              onChange={(e) => setTokModel(e.target.value)}
              className="h-8 text-[13px] font-mono"
            />
            <Input
              placeholder="Custom base URL (optional)"
              value={tokBaseUrl}
              onChange={(e) => setTokBaseUrl(e.target.value)}
              className="h-8 text-[13px] font-mono"
            />
            <div className="flex gap-2">
              <Input
                type="number"
                min={10000}
                step={10000}
                value={tokLimit}
                onChange={(e) => setTokLimit(e.target.value)}
                aria-label="Daily token limit"
                className="h-8 text-[13px] flex-1"
              />
              <Button type="submit" size="xs">
                <Plus className="size-3.5" />
                Add key
              </Button>
            </div>
          </form>
        )}
      </section>

      {/* Auto-drive policy section */}
      {isOwner && (
        <section className="rounded-2xl border border-[var(--rule)] bg-[var(--surface)] p-4 space-y-3">
          <h2 className="text-[14.5px] font-semibold">Auto-Drive Policy</h2>
          <form onSubmit={savePolicy} className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[13px]">
            <div className="space-y-1">
              <label className="text-[12px] text-[var(--ink-muted)]">Default behavior</label>
              <select
                aria-label="Default auto-drive behavior"
                value={defaultAuto}
                onChange={(e) => setDefaultAuto(e.target.value as WorkspaceAutoDrive)}
                className="w-full h-8 rounded-md border border-[var(--rule)] bg-[var(--surface)] px-2"
              >
                <option value="aggressive">Aggressive (auto-start new ideas)</option>
                <option value="conservative">Conservative (manual promote)</option>
                <option value="off">Off</option>
              </select>
            </div>
            <div className="space-y-1">
              <label className="text-[12px] text-[var(--ink-muted)]">Global daily token cap</label>
              <Input
                type="number"
                min={10000}
                step={10000}
                value={globalLimit}
                onChange={(e) => setGlobalLimit(e.target.value)}
                className="h-8 text-[13px]"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[12px] text-[var(--ink-muted)]">Step cooldown (seconds)</label>
              <Input
                type="number"
                min={15}
                value={cooldown}
                onChange={(e) => setCooldown(e.target.value)}
                className="h-8 text-[13px]"
              />
            </div>
            <div className="space-y-1">
              <label className="text-[12px] text-[var(--ink-muted)]">
                Escalate to Needs You after N failures
              </label>
              <Input
                type="number"
                min={1}
                max={10}
                value={maxFail}
                onChange={(e) => setMaxFail(e.target.value)}
                className="h-8 text-[13px]"
              />
            </div>
            <div className="sm:col-span-2 flex justify-end">
              <Button type="submit" size="xs">
                Save policy
              </Button>
            </div>
          </form>
        </section>
      )}
    </div>
  );
}
