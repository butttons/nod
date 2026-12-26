export type DecisionStatus = "pending" | "answered" | "snoozed";
export type DecisionKind = "choice" | "confirm" | "freeform";
export type DecisionPriority = "blocking" | "async";

export interface DecisionOption {
  key: string;
  label: string;
  description?: string;
  recommended?: boolean;
  tone?: "default" | "danger" | "primary";
}

export interface NormalizedDiff {
  file: string;
  added: number;
  removed: number;
  hunk: string;
}

export interface DecisionContext {
  summary?: string;
  body?: string;
  file?: string;
  lines?: string;
  url?: string;
  diff?: string | NormalizedDiff;
  metadata?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface DecisionAgent {
  agentId: string;
  title?: string;
  host?: string;
  serverId?: string;
  parentAgentId?: string;
  repo?: string;
  branch?: string;
  status?: string;
  [key: string]: unknown;
}

export interface DecisionAnswer {
  choiceKeys?: string[];
  freeform?: string;
  pin?: boolean;
  pinToTape?: boolean;
  pinTtl?: string;
  answeredAt: string;
  answeredBy: string;
  resumedMs?: number;
}

export interface Decision {
  id: string;
  status: DecisionStatus;
  kind: DecisionKind;
  priority: DecisionPriority;
  question: string;
  options: DecisionOption[];
  context: DecisionContext;
  agent: DecisionAgent | null;
  wake?: boolean;
  wakePaseo: boolean;
  snoozedUntil: string | null;
  answer: DecisionAnswer | null;
  createdAt: string;
  updatedAt: string;
}

export interface AgentRecord {
  agentId: string;
  title: string | null;
  host: string | null;
  serverId: string | null;
  parentAgentId: string | null;
  repo: string | null;
  branch: string | null;
  status: string;
  lastSeenAt: string;
}

export interface EnrichedAgent extends AgentRecord {
  pendingCount: number;
  blockingCount: number;
}

export interface HostSummary {
  host: string;
  online: boolean;
  agentCount: number;
  waitingCount: number;
  blockingCount: number;
  lastSeenAt: string | null;
}

export interface InboxStats {
  pending: number;
  blocking: number;
  async: number;
  answered: number;
  medianNodSeconds: number | null;
}

export interface PushSubscriptionInput {
  endpoint: string;
  keys: {
    p256dh: string;
    auth: string;
  };
  userAgent?: string;
}

export interface PushSubscriptionRecord {
  endpoint: string;
  p256dh: string;
  auth: string;
  userAgent: string | null;
  createdAt: string;
}

export interface AuthContext {
  kind: "dev" | "cf-access" | "bearer" | "service-token";
  subject: string;
}

export interface Env {
  NOD_HUB: DurableObjectNamespace;
  ASSETS?: Fetcher;
  DEV_BYPASS_AUTH?: string;
  NOD_API_TOKEN?: string;
  CF_ACCESS_TEAM_DOMAIN?: string;
  CF_ACCESS_AUD?: string;
  CF_ACCESS_SERVICE_CLIENT_ID?: string;
  CF_ACCESS_SERVICE_CLIENT_SECRET?: string;
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  VAPID_SUBJECT?: string;
}

export type HubEvent =
  | { type: "hello"; time: string }
  | { type: "pong"; time: string }
  | { type: "decision.created"; decision: Decision }
  | { type: "decision.answered"; decision: Decision }
  | { type: "decision.snoozed"; decision: Decision }
  | { type: "agent.heartbeat"; agent: AgentRecord };
