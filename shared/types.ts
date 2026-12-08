export type ProjectStatus = "needs_you" | "active" | "idea" | "paused" | "done";
export type AutoDriveMode = "inherit" | "aggressive" | "conservative" | "off";
export type WorkspaceAutoDrive = "aggressive" | "conservative" | "off";
export type ExecutionKind = "auto" | "lightweight" | "machine";
export type RunState = "idle" | "queued" | "running" | "waiting";
export type Visibility = "org" | "private";
export type MemberRole = "owner" | "member";

export type CodingAgentName = "claude" | "codex" | "opencode" | "amp" | "pi" | "mock";

export interface Member {
  id: string;
  username: string;
  name: string;
  role: MemberRole;
  active: boolean;
  createdAt: number;
}

export interface Invite {
  id: string;
  code: string;
  role: MemberRole;
  createdBy: string;
  expiresAt: number;
  usedBy: string | null;
  usedAt: number | null;
}

export interface WorkspaceSettings {
  name: string;
  defaultAutoDrive: WorkspaceAutoDrive;
  stepCooldownSec: number;
  maxConsecutiveFailures: number;
  globalDailyTokenLimit: number;
}

export interface ProjectSummary {
  id: string;
  title: string;
  rank: number;
  status: ProjectStatus;
  autoDrive: AutoDriveMode;
  executionKind: ExecutionKind;
  preferredAgent: CodingAgentName | null;
  repoUrl: string | null;
  latestSummary: string;
  nextStep: string;
  activeRunState: RunState;
  activeMachineName: string | null;
  pendingApprovalCount: number;
  dailyTokenLimit: number;
  tokensUsedToday: number;
  visibility: Visibility;
  ownerId: string;
  createdAt: number;
  updatedAt: number;
}

export interface ProjectMeta {
  id: string;
  title: string;
  brief: string;
  repoUrl: string | null;
  branch: string | null;
  status: ProjectStatus;
  autoDrive: AutoDriveMode;
  executionKind: ExecutionKind;
  preferredAgent: CodingAgentName | null;
  dailyTokenLimit: number;
  tokensUsedToday: number;
  latestSummary: string;
  nextStep: string;
  activeRunState: RunState;
  activeRunId: string | null;
  activeMachineId: string | null;
  activeMachineName: string | null;
  sessionId: string | null;
  worktreePath: string | null;
  consecutiveFailures: number;
  lastRunAt: number | null;
  visibility: Visibility;
  ownerId: string;
  createdAt: number;
  updatedAt: number;
}

export type TimelineEventKind =
  | "human"
  | "assistant"
  | "activity"
  | "artifact"
  | "approval"
  | "system";

export interface ActivityPayload {
  title: string;
  detail?: string;
  status: "running" | "succeeded" | "failed" | "stopped" | "queued" | "unknown";
}

export interface ArtifactPayload {
  name: string;
  fileId?: string;
  mimeType?: string;
  size?: number;
  url?: string;
  kind: "file" | "image" | "video" | "markdown" | "diff" | "link";
  summary?: string;
}

export interface ApprovalPayload {
  approvalId: string;
  kind: "question" | "permission";
  prompt: string;
  detail?: string;
  options?: { id: string; label: string; description?: string }[];
  allowFreeText?: boolean;
  state: "pending" | "answered" | "expired";
  answer?: string;
  answeredBy?: string;
  answeredAt?: number;
}

export interface TimelineEvent {
  id: string;
  runId: string | null;
  eventIndex: number;
  kind: TimelineEventKind;
  authorId: string | null;
  authorName: string;
  text: string;
  activity?: ActivityPayload;
  artifact?: ArtifactPayload;
  approval?: ApprovalPayload;
  createdAt: number;
}

export interface MachineInfo {
  id: string;
  name: string;
  os: string;
  agents: CodingAgentName[];
  maxSlots: number;
  activeSlots: number;
  status: "online" | "offline";
  permissionMode: "default" | "auto";
  isBuiltin?: boolean;
  lastSeenAt: number;
  createdAt: number;
}

export type TokenProvider = "openai" | "anthropic" | "openrouter" | "deepseek" | "custom";

export interface TokenAccountInfo {
  id: string;
  name: string;
  provider: TokenProvider;
  baseUrl: string | null;
  defaultModel: string;
  dailyTokenLimit: number;
  tokensUsedToday: number;
  priority: number;
  enabled: boolean;
  createdAt: number;
}

export interface ResourceSnapshot {
  machines: MachineInfo[];
  tokenAccounts: TokenAccountInfo[];
  totalSlots: number;
  usedSlots: number;
  onlineMachines: number;
  totalDailyTokens: number;
  usedDailyTokens: number;
  budgetPercent: number;
}

export interface WorkspaceSnapshot {
  me: Member;
  settings: WorkspaceSettings;
  members: Member[];
  projects: ProjectSummary[];
  resources: ResourceSnapshot;
  pushPublicKey: string | null;
}

export interface ProjectDetailSnapshot {
  meta: ProjectMeta;
  events: TimelineEvent[];
}
