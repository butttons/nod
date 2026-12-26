export type DecisionStatus = 'pending' | 'answered' | 'snoozed' | 'expired';

export type PinTtl = '2d' | '7d' | 'forever';

export type WsState = 'connecting' | 'connected' | 'disconnected';

export interface LineageNode {
  name: string;
  host?: string;
  branch?: string;
  status?: 'running' | 'waiting' | 'idle';
  agentId?: string;
}

export interface DecisionOption {
  id: string;
  key: string;
  label: string;
  shortLabel?: string;
  description?: string;
  recommended?: boolean;
}

export interface DecisionDiff {
  file: string;
  added: number;
  removed: number;
  startLine?: number;
  lines: string;
}

export interface DecisionMetaItem {
  label: string;
  value: string;
  tone?: 'ok' | 'bad' | 'default';
}

export interface DecisionLink {
  label?: string;
  url: string;
}

export interface DecisionContext {
  diff?: DecisionDiff;
  meta?: DecisionMetaItem[];
  payload?: unknown;
  links?: DecisionLink[];
}

export interface DecisionAnswer {
  optionId?: string;
  optionKey?: string;
  choiceKeys?: string[];
  label?: string;
  text?: string;
  pinned?: boolean;
  pinTtl?: PinTtl;
  answeredBy?: string;
}

export interface Decision {
  id: string;
  question: string;
  blocking: boolean;
  status: DecisionStatus;
  kind?: 'choice' | 'approve' | 'freeform';
  createdAt: string;
  snoozedUntil?: string;
  answeredAt?: string;
  resumedMs?: number;
  host: string;
  repo: string;
  branch: string;
  agentId?: string;
  agentName: string;
  serverId?: string;
  lineage: LineageNode[];
  options: DecisionOption[];
  context?: DecisionContext;
  answer?: DecisionAnswer;
}

export interface AgentNode {
  id: string;
  name: string;
  host: string;
  repo?: string;
  branch?: string;
  parentId?: string;
  depth?: number;
  status: 'running' | 'waiting' | 'idle';
  lastSeen?: string;
  serverId?: string;
  waitingBlocking?: number;
  waitingAsync?: number;
}

export interface HostGroup {
  host: string;
  status: 'online' | 'waiting' | 'idle';
  agentCount: number;
  waitingCount: number;
  blockingCount: number;
  agents: AgentNode[];
}

export interface HostInfo {
  host: string;
  status?: 'online' | 'waiting' | 'idle';
}

export interface AnswerPayload {
  optionId?: string;
  optionKey?: string;
  choiceKeys?: string[];
  label?: string;
  text?: string;
  pin?: boolean;
  pinTtl?: PinTtl;
}

export type WsEvent =
  | { type: 'decision.created'; decision: Decision }
  | { type: 'decision.answered'; decisionId: string; answer?: DecisionAnswer; answeredAt?: string; resumedMs?: number; decision?: Decision }
  | { type: 'decision.snoozed'; decisionId: string; snoozedUntil: string; decision?: Decision }
  | { type: 'agent.heartbeat'; agent: AgentNode }
  | { type: 'pong' }
  | { type: 'unknown' };
