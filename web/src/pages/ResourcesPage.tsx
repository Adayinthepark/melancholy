import { Fragment, useState } from "react";
import {
  ArrowLeft,
  Copy,
  KeyRound,
  Plus,
  Server,
  Terminal,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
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
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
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
  const [defaultAuto, setDefaultAuto] = useState<WorkspaceAutoDrive>(
    settings.defaultAutoDrive,
  );
  const [cooldown, setCooldown] = useState(String(settings.stepCooldownSec));
  const [maxFail, setMaxFail] = useState(
    String(settings.maxConsecutiveFailures),
  );
  const [globalLimit, setGlobalLimit] = useState(
    String(settings.globalDailyTokenLimit),
  );

  async function addMachine(e: React.FormEvent) {
    e.preventDefault();
    if (!machineName.trim()) return;
    try {
      const res = await post<{ machine: MachineInfo; token: string }>(
        "/resources/machines",
        {
          name: machineName.trim(),
          maxSlots: Number(machineSlots) || 2,
          permissionMode: machinePerm,
        },
      );
      setCreatedMachine(res);
      setMachineName("");
      await onRefresh();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Could not add machine",
      );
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

  const origin =
    typeof window !== "undefined"
      ? window.location.origin
      : "https://your-server";

  return (
    <div className="mx-auto flex w-full max-w-[740px] flex-col gap-5 px-3 pt-4 pb-16 sm:px-4">
      <div className="flex items-center gap-2">
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label="Back to list"
          onClick={onBack}
        >
          <ArrowLeft className="size-4" />
        </Button>
        <div>
          <h1 className="text-base font-semibold tracking-tight">
            AI Resources
          </h1>
          <p className="text-xs text-muted-foreground">
            Pool machines and token budgets; Auto-Drive allocates them by
            project rank.
          </p>
        </div>
      </div>

      {/* Summary strip */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Card size="sm">
          <CardHeader className="gap-0.5">
            <CardDescription className="text-[11px] uppercase tracking-wider">
              Machines
            </CardDescription>
            <CardTitle className="text-lg font-semibold tabular-nums">
              {resources.onlineMachines} / {resources.machines.length}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {resources.usedSlots}/{resources.totalSlots} slots busy
          </CardContent>
        </Card>

        <Card size="sm">
          <CardHeader className="gap-0.5">
            <CardDescription className="text-[11px] uppercase tracking-wider">
              Token burn
            </CardDescription>
            <CardTitle className="text-lg font-semibold tabular-nums">
              {resources.budgetPercent}%
            </CardTitle>
          </CardHeader>
          <CardContent className="truncate font-mono text-xs text-muted-foreground">
            {resources.usedDailyTokens.toLocaleString()} /{" "}
            {resources.totalDailyTokens.toLocaleString()}
          </CardContent>
        </Card>

        <Card size="sm">
          <CardHeader className="gap-0.5">
            <CardDescription className="text-[11px] uppercase tracking-wider">
              Auto-drive
            </CardDescription>
            <CardTitle className="text-lg font-semibold capitalize">
              {settings.defaultAutoDrive}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            {settings.stepCooldownSec}s cooldown
          </CardContent>
        </Card>
      </div>

      {/* Machines section */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm font-semibold">
            <Server className="size-4 text-muted-foreground" />
            Machines (sandbox-agent runners)
          </CardTitle>
          <CardDescription>
            Connect dev machines over outbound WebSocket with per-project git
            worktrees.
          </CardDescription>
        </CardHeader>

        <CardContent className="flex flex-col gap-4">
          {resources.machines.length === 0 ? (
            <Empty className="border py-6">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Server className="size-4" />
                </EmptyMedia>
                <EmptyTitle>No coding machines connected</EmptyTitle>
                <EmptyDescription>
                  Lightweight idea research still runs automatically on this
                  2c4g server.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="overflow-hidden rounded-lg border">
              {resources.machines.map((m, idx) => (
                <Fragment key={m.id}>
                  {idx > 0 && <Separator />}
                  <div className="flex items-center justify-between gap-3 px-3 py-2.5">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="status-dot"
                          data-state={
                            m.status === "online" ? "succeeded" : "idle"
                          }
                        />
                        <span className="text-sm font-medium">{m.name}</span>
                        <Badge
                          variant="secondary"
                          className="font-mono text-[11px]"
                        >
                          {m.activeSlots}/{m.maxSlots} slots
                        </Badge>
                        <Badge variant="outline" className="text-[11px]">
                          {m.permissionMode}
                        </Badge>
                      </div>
                      <div className="mt-0.5 truncate font-mono text-xs text-muted-foreground">
                        {m.os} ·{" "}
                        {m.agents.length
                          ? m.agents.join(", ")
                          : "waiting for heartbeat"}
                      </div>
                    </div>
                    {isOwner && (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            variant="ghost"
                            size="icon-xs"
                            aria-label={`Remove ${m.name}`}
                            onClick={() =>
                              void del(`/resources/machines/${m.id}`).then(() =>
                                onRefresh(),
                              )
                            }
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent>Remove machine</TooltipContent>
                      </Tooltip>
                    )}
                  </div>
                </Fragment>
              ))}
            </div>
          )}

          {createdMachine && (
            <Alert>
              <Terminal className="size-4" />
              <AlertTitle>
                Connect {createdMachine.machine.name} (token shown once)
              </AlertTitle>
              <AlertDescription className="mt-2 flex min-w-0 flex-col gap-2">
                <pre className="w-full max-w-full overflow-x-auto rounded-md border bg-muted/60 p-2.5 font-mono text-xs text-foreground">
                  {`export MELANCHOLY_RUNNER_TOKEN="${createdMachine.token}"\nnpx --yes @melancholy/runner --url ${origin} --slots ${createdMachine.machine.maxSlots} --permission ${createdMachine.machine.permissionMode}`}
                </pre>
                <div>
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
                    <Copy data-icon="inline-start" className="size-3" />
                    Copy command
                  </Button>
                </div>
              </AlertDescription>
            </Alert>
          )}

          {isOwner && (
            <>
              <Separator />
              <form
                onSubmit={addMachine}
                className="flex flex-wrap items-center gap-2"
              >
                <Input
                  placeholder="Machine name (e.g. Mac Studio)"
                  value={machineName}
                  onChange={(e) => setMachineName(e.target.value)}
                  className="min-w-[160px] flex-1"
                />
                <Input
                  type="number"
                  min={1}
                  max={16}
                  value={machineSlots}
                  onChange={(e) => setMachineSlots(e.target.value)}
                  aria-label="Max concurrent slots"
                  title="Concurrent worktree slots"
                  className="w-20"
                />
                <Select
                  value={machinePerm}
                  onValueChange={(v) =>
                    setMachinePerm(v as "default" | "auto")
                  }
                >
                  <SelectTrigger
                    aria-label="Machine permission mode"
                    className="w-[140px]"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="default">Ask approval</SelectItem>
                      <SelectItem value="auto">Auto approve</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <Button type="submit" size="default">
                  <Plus data-icon="inline-start" className="size-3.5" />
                  Add machine
                </Button>
              </form>
            </>
          )}
        </CardContent>
      </Card>

      {/* Token Accounts section */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm font-semibold">
            <KeyRound className="size-4 text-muted-foreground" />
            Tokens &amp; API Accounts
          </CardTitle>
          <CardDescription>
            API keys are AES-GCM encrypted at rest and metered per day.
          </CardDescription>
        </CardHeader>

        <CardContent className="flex flex-col gap-4">
          {resources.tokenAccounts.length === 0 ? (
            <Empty className="border py-6">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <KeyRound className="size-4" />
                </EmptyMedia>
                <EmptyTitle>No token accounts configured</EmptyTitle>
                <EmptyDescription>
                  Add an OpenAI, Anthropic, OpenRouter, or DeepSeek key to power
                  live 2c4g Pi research passes.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="overflow-hidden rounded-lg border">
              {resources.tokenAccounts.map((t, idx) => (
                <Fragment key={t.id}>
                  {idx > 0 && <Separator />}
                  <div className="flex items-center justify-between gap-3 px-3 py-2.5">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className="status-dot"
                          data-state={t.enabled ? "succeeded" : "idle"}
                        />
                        <span className="text-sm font-medium">{t.name}</span>
                        <Badge
                          variant="secondary"
                          className="font-mono text-[11px]"
                        >
                          {t.provider} · {t.defaultModel}
                        </Badge>
                      </div>
                      <div className="mt-0.5 font-mono text-xs text-muted-foreground">
                        Today: {t.tokensUsedToday.toLocaleString()} /{" "}
                        {t.dailyTokenLimit.toLocaleString()} tokens
                      </div>
                    </div>
                    {isOwner && (
                      <div className="flex shrink-0 items-center gap-2">
                        <Switch
                          size="sm"
                          checked={t.enabled}
                          aria-label={`Toggle ${t.name}`}
                          onCheckedChange={(checked) =>
                            void patch(`/resources/tokens/${t.id}`, {
                              enabled: checked,
                            }).then(() => onRefresh())
                          }
                        />
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon-xs"
                              aria-label={`Delete ${t.name}`}
                              onClick={() =>
                                void del(`/resources/tokens/${t.id}`).then(() =>
                                  onRefresh(),
                                )
                              }
                            >
                              <Trash2 className="size-3.5" />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>Delete token account</TooltipContent>
                        </Tooltip>
                      </div>
                    )}
                  </div>
                </Fragment>
              ))}
            </div>
          )}

          {isOwner && (
            <>
              <Separator />
              <form
                onSubmit={addToken}
                className="grid grid-cols-1 gap-2.5 sm:grid-cols-2"
              >
                <Input
                  placeholder="Account label (e.g. OpenAI Main)"
                  value={tokName}
                  onChange={(e) => setTokName(e.target.value)}
                />
                <Select
                  value={tokProvider}
                  onValueChange={(v) => setTokProvider(v as TokenProvider)}
                >
                  <SelectTrigger aria-label="Token provider" className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="openai">OpenAI</SelectItem>
                      <SelectItem value="anthropic">Anthropic</SelectItem>
                      <SelectItem value="openrouter">OpenRouter</SelectItem>
                      <SelectItem value="deepseek">DeepSeek</SelectItem>
                      <SelectItem value="custom">
                        Custom OpenAI-compatible
                      </SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
                <Input
                  type="password"
                  placeholder="API Key (AES-GCM encrypted)"
                  value={tokKey}
                  onChange={(e) => setTokKey(e.target.value)}
                />
                <Input
                  placeholder="Default model (e.g. gpt-4.1-mini)"
                  value={tokModel}
                  onChange={(e) => setTokModel(e.target.value)}
                  className="font-mono text-xs"
                />
                <Input
                  placeholder="Custom base URL (optional)"
                  value={tokBaseUrl}
                  onChange={(e) => setTokBaseUrl(e.target.value)}
                  className="font-mono text-xs"
                />
                <div className="flex items-center gap-2">
                  <Input
                    type="number"
                    min={10000}
                    step={10000}
                    value={tokLimit}
                    onChange={(e) => setTokLimit(e.target.value)}
                    aria-label="Daily token limit"
                    className="flex-1"
                  />
                  <Button type="submit" size="default">
                    <Plus data-icon="inline-start" className="size-3.5" />
                    Add key
                  </Button>
                </div>
              </form>
            </>
          )}
        </CardContent>
      </Card>

      {/* Auto-drive policy section */}
      {isOwner && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-semibold">
              Auto-Drive Policy
            </CardTitle>
            <CardDescription>
              Control how new ideas start, cooldown cadence, and global token
              guardrails.
            </CardDescription>
          </CardHeader>
          <form onSubmit={savePolicy} className="flex flex-col gap-4">
            <CardContent>
              <FieldGroup className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field>
                  <FieldLabel htmlFor="default-auto-drive">
                    Default auto-drive behavior
                  </FieldLabel>
                  <Select
                    value={defaultAuto}
                    onValueChange={(v) =>
                      setDefaultAuto(v as WorkspaceAutoDrive)
                    }
                  >
                    <SelectTrigger
                      id="default-auto-drive"
                      aria-label="Default auto-drive behavior"
                      className="w-full"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        <SelectItem value="aggressive">
                          Aggressive (auto-start new ideas)
                        </SelectItem>
                        <SelectItem value="conservative">
                          Conservative (manual promote)
                        </SelectItem>
                        <SelectItem value="off">Off</SelectItem>
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>

                <Field>
                  <FieldLabel htmlFor="global-daily-cap">
                    Global daily token cap
                  </FieldLabel>
                  <Input
                    id="global-daily-cap"
                    type="number"
                    min={10000}
                    step={10000}
                    value={globalLimit}
                    onChange={(e) => setGlobalLimit(e.target.value)}
                  />
                </Field>

                <Field>
                  <FieldLabel htmlFor="step-cooldown">
                    Step cooldown (seconds)
                  </FieldLabel>
                  <Input
                    id="step-cooldown"
                    type="number"
                    min={15}
                    value={cooldown}
                    onChange={(e) => setCooldown(e.target.value)}
                  />
                </Field>

                <Field>
                  <FieldLabel htmlFor="max-failures">
                    Escalate to Needs You after N failures
                  </FieldLabel>
                  <Input
                    id="max-failures"
                    type="number"
                    min={1}
                    max={10}
                    value={maxFail}
                    onChange={(e) => setMaxFail(e.target.value)}
                  />
                </Field>
              </FieldGroup>
            </CardContent>
            <CardFooter className="justify-end">
              <Button type="submit" size="sm">
                Save policy
              </Button>
            </CardFooter>
          </form>
        </Card>
      )}
    </div>
  );
}
