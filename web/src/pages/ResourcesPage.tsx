import { Fragment, useState } from "react";
import {
  ArrowLeft,
  Check,
  Copy,
  KeyRound,
  Pencil,
  Plus,
  Server,
  Terminal,
  Trash2,
  X,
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

const DEFAULT_MODELS: Record<TokenProvider, string> = {
  openai: "gpt-4.1-mini",
  anthropic: "claude-sonnet-4-5",
  openrouter: "openai/gpt-4.1-mini",
  deepseek: "deepseek-chat",
  custom: "gpt-4.1-mini",
};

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

  // Machine form & inline rename
  const [machineName, setMachineName] = useState("");
  const [machinePerm, setMachinePerm] = useState<"default" | "auto">("default");
  const [editingMachineId, setEditingMachineId] = useState<string | null>(null);
  const [editingMachineName, setEditingMachineName] = useState("");
  const [createdMachine, setCreatedMachine] = useState<{
    machine: MachineInfo;
    token: string;
  } | null>(null);

  // LLM API key form (no per-key token limits; optional limits live per task)
  const [tokName, setTokName] = useState("");
  const [tokProvider, setTokProvider] = useState<TokenProvider>("openai");
  const [tokKey, setTokKey] = useState("");
  const [tokModel, setTokModel] = useState(DEFAULT_MODELS.openai);
  const [tokBaseUrl, setTokBaseUrl] = useState("");

  // Auto-drive policy form
  const [defaultAuto, setDefaultAuto] = useState<WorkspaceAutoDrive>(
    settings.defaultAutoDrive,
  );
  const [cooldown, setCooldown] = useState(String(settings.stepCooldownSec));
  const [maxFail, setMaxFail] = useState(
    String(settings.maxConsecutiveFailures),
  );

  function handleProviderChange(next: TokenProvider) {
    const prevDefault = DEFAULT_MODELS[tokProvider];
    setTokProvider(next);
    if (!tokModel.trim() || tokModel === prevDefault) {
      setTokModel(DEFAULT_MODELS[next]);
    }
  }

  async function addMachine(e: React.FormEvent) {
    e.preventDefault();
    if (!machineName.trim()) return;
    try {
      const res = await post<{ machine: MachineInfo; token: string }>(
        "/resources/machines",
        {
          name: machineName.trim(),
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

  async function saveMachineRename(machineId: string) {
    const trimmed = editingMachineName.trim();
    if (!trimmed) return;
    try {
      await patch(`/resources/machines/${machineId}`, { name: trimmed });
      setEditingMachineId(null);
      setEditingMachineName("");
      toast.success("Machine renamed.");
      await onRefresh();
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Could not rename machine",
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
        defaultModel: tokModel.trim() || DEFAULT_MODELS[tokProvider],
        baseUrl: tokBaseUrl.trim() || null,
      });
      setTokName("");
      setTokKey("");
      setTokBaseUrl("");
      toast.success("API key added and encrypted.");
      await onRefresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not add key");
    }
  }

  async function savePolicy(e: React.FormEvent) {
    e.preventDefault();
    try {
      await put("/workspace/settings", {
        defaultAutoDrive: defaultAuto,
        stepCooldownSec: Number(cooldown) || 300,
        maxConsecutiveFailures: Number(maxFail) || 2,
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
            Pool machines and LLM keys; Auto-Drive allocates capacity
            dynamically by project rank.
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
            {resources.totalSlots > 0
              ? `${resources.usedSlots}/${resources.totalSlots} slots busy`
              : "Auto-scaled on connect"}
          </CardContent>
        </Card>

        <Card size="sm">
          <CardHeader className="gap-0.5">
            <CardDescription className="text-[11px] uppercase tracking-wider">
              Tokens today
            </CardDescription>
            <CardTitle className="font-mono text-lg font-semibold tabular-nums">
              {resources.usedDailyTokens.toLocaleString()}
            </CardTitle>
          </CardHeader>
          <CardContent className="text-xs text-muted-foreground">
            Metered · optional per-task cap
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
            Machines
          </CardTitle>
          <CardDescription>
            Built-in server runs lightweight research passes; connect external
            dev machines over WebSocket with auto-scaled concurrency.
          </CardDescription>
        </CardHeader>

        <CardContent className="flex flex-col gap-4">
          {resources.machines.length === 0 ? (
            <Empty className="border py-6">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <Server className="size-4" />
                </EmptyMedia>
                <EmptyTitle>No machines registered</EmptyTitle>
                <EmptyDescription>
                  Add a coding machine below to run repository tasks.
                </EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="overflow-hidden rounded-lg border">
              {resources.machines.map((m, idx) => {
                const isEditing = editingMachineId === m.id;
                return (
                  <Fragment key={m.id}>
                    {idx > 0 && <Separator />}
                    <div className="flex items-center justify-between gap-3 px-3 py-2.5">
                      <div className="min-w-0 flex-1">
                        {isEditing ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              void saveMachineRename(m.id);
                            }}
                            className="flex items-center gap-1.5"
                          >
                            <Input
                              aria-label="Rename machine"
                              value={editingMachineName}
                              onChange={(e) =>
                                setEditingMachineName(e.target.value)
                              }
                              onKeyDown={(e) => {
                                if (e.key === "Escape") {
                                  setEditingMachineId(null);
                                  setEditingMachineName("");
                                }
                              }}
                              autoFocus
                              className="h-7 max-w-[240px] text-sm"
                            />
                            <Button
                              type="submit"
                              variant="default"
                              size="icon-xs"
                              aria-label="Save name"
                            >
                              <Check className="size-3.5" />
                            </Button>
                            <Button
                              type="button"
                              variant="ghost"
                              size="icon-xs"
                              aria-label="Cancel rename"
                              onClick={() => {
                                setEditingMachineId(null);
                                setEditingMachineName("");
                              }}
                            >
                              <X className="size-3.5" />
                            </Button>
                          </form>
                        ) : (
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className="status-dot"
                              data-state={
                                m.status === "online" ? "succeeded" : "idle"
                              }
                            />
                            <span className="text-sm font-medium">
                              {m.name}
                            </span>
                            {m.isBuiltin && (
                              <Badge variant="outline" className="text-[11px]">
                                Built-in
                              </Badge>
                            )}
                            <Badge
                              variant="secondary"
                              className="font-mono text-[11px]"
                            >
                              {m.maxSlots > 0
                                ? `${m.activeSlots}/${m.maxSlots} slots`
                                : "auto slots"}
                            </Badge>
                            {!m.isBuiltin && (
                              <Badge variant="outline" className="text-[11px]">
                                {m.permissionMode}
                              </Badge>
                            )}
                          </div>
                        )}
                        <div className="mt-0.5 truncate font-mono text-xs text-muted-foreground">
                          {m.os} ·{" "}
                          {m.agents.length
                            ? m.agents.join(", ")
                            : "waiting for heartbeat"}
                        </div>
                      </div>

                      {isOwner && !isEditing && (
                        <div className="flex shrink-0 items-center gap-0.5">
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <Button
                                variant="ghost"
                                size="icon-xs"
                                aria-label={`Rename ${m.name}`}
                                onClick={() => {
                                  setEditingMachineId(m.id);
                                  setEditingMachineName(m.name);
                                }}
                              >
                                <Pencil className="size-3.5" />
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>Rename</TooltipContent>
                          </Tooltip>
                          {!m.isBuiltin && (
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon-xs"
                                  aria-label={`Remove ${m.name}`}
                                  onClick={() =>
                                    void del(`/resources/machines/${m.id}`).then(
                                      () => onRefresh(),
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
                      )}
                    </div>
                  </Fragment>
                );
              })}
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
                  {`export MELANCHOLY_RUNNER_TOKEN="${createdMachine.token}"\nnpx --yes @melancholy/runner --url ${origin} --permission ${createdMachine.machine.permissionMode}`}
                </pre>
                <div>
                  <Button
                    size="xs"
                    variant="outline"
                    onClick={() => {
                      void navigator.clipboard.writeText(
                        `export MELANCHOLY_RUNNER_TOKEN="${createdMachine.token}"\nnode packages/runner/bin.mjs --url ${origin} --permission ${createdMachine.machine.permissionMode}`,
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
                  className="min-w-[180px] flex-1"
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

      {/* LLM Keys section */}
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-sm font-semibold">
            <KeyRound className="size-4 text-muted-foreground" />
            LLM API Keys
          </CardTitle>
          <CardDescription>
            API keys are AES-GCM encrypted at rest with no per-key token caps.
          </CardDescription>
        </CardHeader>

        <CardContent className="flex flex-col gap-4">
          {resources.tokenAccounts.length === 0 ? (
            <Empty className="border py-6">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <KeyRound className="size-4" />
                </EmptyMedia>
                <EmptyTitle>No LLM API keys configured</EmptyTitle>
                <EmptyDescription>
                  Add an OpenAI, Anthropic, OpenRouter, or DeepSeek key to power
                  live Pi research passes on the built-in server.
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
                        Today: {t.tokensUsedToday.toLocaleString()} tokens used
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
                          <TooltipContent>Delete API key</TooltipContent>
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
                  placeholder="Account label (e.g. DeepSeek)"
                  value={tokName}
                  onChange={(e) => setTokName(e.target.value)}
                />
                <Select
                  value={tokProvider}
                  onValueChange={(v) => handleProviderChange(v as TokenProvider)}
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
                  placeholder="Default model"
                  value={tokModel}
                  onChange={(e) => setTokModel(e.target.value)}
                  className="font-mono text-xs"
                />
                <div className="flex items-center gap-2 sm:col-span-2">
                  <Input
                    placeholder="Custom base URL (optional)"
                    value={tokBaseUrl}
                    onChange={(e) => setTokBaseUrl(e.target.value)}
                    className="flex-1 font-mono text-xs"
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
              Control how new ideas start, cooldown cadence, and failure
              escalation.
            </CardDescription>
          </CardHeader>
          <form onSubmit={savePolicy} className="flex flex-col gap-4">
            <CardContent>
              <FieldGroup className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field className="sm:col-span-2">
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
