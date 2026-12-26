import { DurableObject } from "cloudflare:workers";
import { parseDiffString } from "./diff";
import { notifyBlockingDecision } from "./push";
import type {
  AgentRecord,
  Decision,
  DecisionAgent,
  DecisionAnswer,
  DecisionContext,
  DecisionKind,
  DecisionOption,
  DecisionPriority,
  DecisionStatus,
  EnrichedAgent,
  Env,
  HostSummary,
  HubEvent,
  InboxStats,
  PushSubscriptionInput,
  PushSubscriptionRecord,
} from "./types";

const AGENT_ONLINE_WINDOW_MS = 5 * 60 * 1000;
const DEFAULT_SNOOZE_MINUTES = 15;

interface DecisionRow {
  id: string;
  status: string;
  kind: string;
  priority: string;
  question: string;
  options_json: string;
  context_json: string;
  agent_json: string | null;
  wake_paseo: number;
  snoozed_until: string | null;
  answer_json: string | null;
  created_at: string;
  updated_at: string;
}

interface AgentRow {
  agent_id: string;
  title: string | null;
  host: string | null;
  server_id: string | null;
  parent_agent_id: string | null;
  repo: string | null;
  branch: string | null;
  status: string;
  last_seen_at: string;
}

interface PushSubRow {
  endpoint: string;
  p256dh: string;
  auth: string;
  user_agent: string | null;
  created_at: string;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8" },
  });
}

function errorResponse(status: number, error: string, message: string): Response {
  return jsonResponse({ error, message }, status);
}

function safeJsonParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function rowToDecision(row: DecisionRow): Decision {
  return {
    id: row.id,
    status: row.status as DecisionStatus,
    kind: row.kind as DecisionKind,
    priority: row.priority as DecisionPriority,
    question: row.question,
    options: safeJsonParse<DecisionOption[]>(row.options_json, []),
    context: safeJsonParse<DecisionContext>(row.context_json, {}),
    agent: row.agent_json ? safeJsonParse<DecisionAgent | null>(row.agent_json, null) : null,
    wake: row.wake_paseo !== 0,
    wakePaseo: row.wake_paseo !== 0,
    snoozedUntil: row.snoozed_until ?? null,
    answer: row.answer_json ? safeJsonParse<DecisionAnswer | null>(row.answer_json, null) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function rowToAgent(row: AgentRow): AgentRecord {
  return {
    agentId: row.agent_id,
    title: row.title ?? null,
    host: row.host ?? null,
    serverId: row.server_id ?? null,
    parentAgentId: row.parent_agent_id ?? null,
    repo: row.repo ?? null,
    branch: row.branch ?? null,
    status: row.status,
    lastSeenAt: row.last_seen_at,
  };
}

function rowToPushSub(row: PushSubRow): PushSubscriptionRecord {
  return {
    endpoint: row.endpoint,
    p256dh: row.p256dh,
    auth: row.auth,
    userAgent: row.user_agent ?? null,
    createdAt: row.created_at,
  };
}

function normalizeContext(raw: unknown): DecisionContext {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return {};
  }
  const ctx: DecisionContext = { ...(raw as Record<string, unknown>) };
  if (typeof ctx.diff === "string") {
    ctx.diff = parseDiffString(ctx.diff);
  }
  return ctx;
}

function normalizeOptions(raw: unknown): DecisionOption[] {
  if (!Array.isArray(raw)) return [];
  const out: DecisionOption[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (typeof item === "string") {
      out.push({ key: String(i + 1), label: item });
    } else if (item && typeof item === "object") {
      const obj = item as Record<string, unknown>;
      const label = typeof obj.label === "string" ? obj.label : typeof obj.title === "string" ? obj.title : "";
      const key = typeof obj.key === "string" && obj.key.length > 0 ? obj.key : String(i + 1);
      if (label || key) {
        out.push({
          key,
          label: label || key,
          ...(typeof obj.description === "string" ? { description: obj.description } : {}),
          ...(typeof obj.recommended === "boolean" ? { recommended: obj.recommended } : {}),
          ...(obj.tone === "default" || obj.tone === "danger" || obj.tone === "primary"
            ? { tone: obj.tone }
            : {}),
        });
      }
    }
  }
  return out;
}

function computeMedian(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid];
  }
  return Math.round(((sorted[mid - 1] + sorted[mid]) / 2) * 10) / 10;
}

function matchesSearch(decision: Decision, query: string): boolean {
  const needle = query.toLowerCase();
  const haystack = [
    decision.id,
    decision.question,
    decision.agent?.title,
    decision.agent?.host,
    decision.agent?.repo,
    decision.agent?.branch,
    decision.agent?.agentId,
    typeof decision.context.summary === "string" ? decision.context.summary : undefined,
    typeof decision.context.body === "string" ? decision.context.body : undefined,
    typeof decision.context.file === "string" ? decision.context.file : undefined,
    decision.options.map((o) => `${o.key} ${o.label} ${o.description ?? ""}`).join(" "),
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  return haystack.includes(needle);
}

export class NodHub extends DurableObject<Env> {
  private readonly sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.initSchema();
  }

  private initSchema(): void {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS decisions (
        id TEXT PRIMARY KEY,
        status TEXT NOT NULL,
        kind TEXT NOT NULL,
        priority TEXT NOT NULL,
        question TEXT NOT NULL,
        options_json TEXT NOT NULL,
        context_json TEXT NOT NULL,
        agent_json TEXT,
        wake_paseo INTEGER NOT NULL DEFAULT 1,
        snoozed_until TEXT,
        answer_json TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_decisions_status_priority
        ON decisions (status, priority, created_at);

      CREATE TABLE IF NOT EXISTS agents (
        agent_id TEXT PRIMARY KEY,
        title TEXT,
        host TEXT,
        server_id TEXT,
        parent_agent_id TEXT,
        repo TEXT,
        branch TEXT,
        status TEXT NOT NULL,
        last_seen_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS push_subscriptions (
        endpoint TEXT PRIMARY KEY,
        p256dh TEXT NOT NULL,
        auth TEXT NOT NULL,
        user_agent TEXT,
        created_at TEXT NOT NULL
      );
    `);
  }

  private unsnoozeExpired(nowIso: string): void {
    this.sql.exec(
      `UPDATE decisions
       SET status = 'pending', snoozed_until = NULL, updated_at = ?
       WHERE status = 'snoozed' AND snoozed_until IS NOT NULL AND snoozed_until <= ?`,
      nowIso,
      nowIso,
    );
  }

  private getDecisionById(id: string): Decision | null {
    const cursor = this.sql.exec<Record<string, SqlStorageValue>>(
      `SELECT * FROM decisions WHERE id = ? LIMIT 1`,
      id,
    );
    const row = cursor.toArray()[0] as unknown as DecisionRow | undefined;
    return row ? rowToDecision(row) : null;
  }

  private listAllDecisions(): Decision[] {
    const cursor = this.sql.exec<Record<string, SqlStorageValue>>(
      `SELECT * FROM decisions ORDER BY created_at ASC`,
    );
    return (cursor.toArray() as unknown as DecisionRow[]).map(rowToDecision);
  }

  private listAllAgents(): AgentRecord[] {
    const cursor = this.sql.exec<Record<string, SqlStorageValue>>(
      `SELECT * FROM agents ORDER BY last_seen_at DESC`,
    );
    return (cursor.toArray() as unknown as AgentRow[]).map(rowToAgent);
  }

  private listPushSubscriptions(): PushSubscriptionRecord[] {
    const cursor = this.sql.exec<Record<string, SqlStorageValue>>(
      `SELECT * FROM push_subscriptions`,
    );
    return (cursor.toArray() as unknown as PushSubRow[]).map(rowToPushSub);
  }

  private upsertAgent(input: {
    agentId: string;
    title?: string | null;
    host?: string | null;
    serverId?: string | null;
    parentAgentId?: string | null;
    repo?: string | null;
    branch?: string | null;
    status: string;
    nowIso: string;
  }): AgentRecord {
    const existingCursor = this.sql.exec<Record<string, SqlStorageValue>>(
      `SELECT * FROM agents WHERE agent_id = ? LIMIT 1`,
      input.agentId,
    );
    const existing = existingCursor.toArray()[0] as unknown as AgentRow | undefined;

    const record: AgentRecord = {
      agentId: input.agentId,
      title: input.title ?? existing?.title ?? null,
      host: input.host ?? existing?.host ?? null,
      serverId: input.serverId ?? existing?.server_id ?? null,
      parentAgentId: input.parentAgentId ?? existing?.parent_agent_id ?? null,
      repo: input.repo ?? existing?.repo ?? null,
      branch: input.branch ?? existing?.branch ?? null,
      status: input.status,
      lastSeenAt: input.nowIso,
    };

    this.sql.exec(
      `INSERT INTO agents (agent_id, title, host, server_id, parent_agent_id, repo, branch, status, last_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(agent_id) DO UPDATE SET
         title = excluded.title,
         host = excluded.host,
         server_id = excluded.server_id,
         parent_agent_id = excluded.parent_agent_id,
         repo = excluded.repo,
         branch = excluded.branch,
         status = excluded.status,
         last_seen_at = excluded.last_seen_at`,
      record.agentId,
      record.title,
      record.host,
      record.serverId,
      record.parentAgentId,
      record.repo,
      record.branch,
      record.status,
      record.lastSeenAt,
    );

    return record;
  }

  public broadcast(event: HubEvent): void {
    const serialized = JSON.stringify(event);
    const sockets = this.ctx.getWebSockets();
    for (const ws of sockets) {
      try {
        ws.send(serialized);
      } catch {
        // Ignore closed or broken sockets.
      }
    }
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    if (typeof message !== "string") return;
    try {
      const parsed = JSON.parse(message) as { type?: string };
      if (parsed.type === "ping") {
        ws.send(JSON.stringify({ type: "pong", time: new Date().toISOString() }));
      }
    } catch {
      // Ignore malformed client frames.
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string, _wasClean: boolean): Promise<void> {
    try {
      ws.close(code, reason);
    } catch {
      // Already closed.
    }
  }

  async webSocketError(ws: WebSocket, _error: unknown): Promise<void> {
    try {
      ws.close(1011, "WebSocket error");
    } catch {
      // Already closed.
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const { pathname } = url;
    const method = request.method.toUpperCase();

    if (method === "GET" && pathname === "/v1/ws") {
      return this.handleWebSocketUpgrade();
    }

    if (method === "POST" && pathname === "/v1/decisions") {
      return this.handleCreateDecision(request);
    }

    if (method === "GET" && pathname === "/v1/decisions") {
      return this.handleListDecisions(url);
    }

    const decisionMatch = /^\/v1\/decisions\/([^/]+)$/.exec(pathname);
    if (method === "GET" && decisionMatch) {
      return this.handleGetDecision(decodeURIComponent(decisionMatch[1]));
    }

    const answerMatch = /^\/v1\/decisions\/([^/]+)\/answer$/.exec(pathname);
    if (method === "POST" && answerMatch) {
      return this.handleAnswerDecision(decodeURIComponent(answerMatch[1]), request);
    }

    const snoozeMatch = /^\/v1\/decisions\/([^/]+)\/snooze$/.exec(pathname);
    if (method === "POST" && snoozeMatch) {
      return this.handleSnoozeDecision(decodeURIComponent(snoozeMatch[1]), request);
    }

    if (method === "POST" && pathname === "/v1/agents/heartbeat") {
      return this.handleAgentHeartbeat(request);
    }

    if (method === "POST" && pathname === "/v1/push/subscribe") {
      return this.handlePushSubscribe(request);
    }

    if (method === "GET" && pathname === "/v1/push/vapid-public-key") {
      return jsonResponse({ publicKey: this.env.VAPID_PUBLIC_KEY ?? null });
    }

    return errorResponse(404, "not_found", `Unknown route: ${method} ${pathname}`);
  }

  private handleWebSocketUpgrade(): Response {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    try {
      server.send(JSON.stringify({ type: "hello", time: new Date().toISOString() }));
    } catch {
      // Ignore send failure on immediate disconnect.
    }
    return new Response(null, { status: 101, webSocket: client });
  }

  private async handleCreateDecision(request: Request): Promise<Response> {
    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return errorResponse(400, "bad_request", "Invalid JSON body");
    }

    const question = typeof body.question === "string" ? body.question.trim() : "";
    if (!question) {
      return errorResponse(400, "bad_request", "Field 'question' is required");
    }

    const options = normalizeOptions(body.options);
    let kind: DecisionKind;
    if (body.kind === "choice" || body.kind === "confirm" || body.kind === "freeform") {
      kind = body.kind;
    } else {
      kind = options.length > 0 ? "choice" : "freeform";
    }

    const priority: DecisionPriority = body.priority === "blocking" ? "blocking" : "async";
    const wakePaseo =
      typeof body.wake === "boolean"
        ? body.wake
        : typeof body.wakePaseo === "boolean"
          ? body.wakePaseo
          : true;
    const context = normalizeContext(body.context);
    const agent =
      body.agent && typeof body.agent === "object" && !Array.isArray(body.agent)
        ? (body.agent as DecisionAgent)
        : null;

    const nowIso = new Date().toISOString();
    const id = `dec_${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;

    const decision: Decision = {
      id,
      status: "pending",
      kind,
      priority,
      question,
      options,
      context,
      agent,
      wake: wakePaseo,
      wakePaseo,
      snoozedUntil: null,
      answer: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    this.sql.exec(
      `INSERT INTO decisions (
        id, status, kind, priority, question, options_json, context_json, agent_json,
        wake_paseo, snoozed_until, answer_json, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      decision.id,
      decision.status,
      decision.kind,
      decision.priority,
      decision.question,
      JSON.stringify(decision.options),
      JSON.stringify(decision.context),
      decision.agent ? JSON.stringify(decision.agent) : null,
      decision.wakePaseo ? 1 : 0,
      null,
      null,
      decision.createdAt,
      decision.updatedAt,
    );

    if (decision.agent?.agentId) {
      this.upsertAgent({
        agentId: decision.agent.agentId,
        title: typeof decision.agent.title === "string" ? decision.agent.title : null,
        host: typeof decision.agent.host === "string" ? decision.agent.host : null,
        serverId: typeof decision.agent.serverId === "string" ? decision.agent.serverId : null,
        parentAgentId:
          typeof decision.agent.parentAgentId === "string" ? decision.agent.parentAgentId : null,
        repo: typeof decision.agent.repo === "string" ? decision.agent.repo : null,
        branch: typeof decision.agent.branch === "string" ? decision.agent.branch : null,
        status: "waiting",
        nowIso,
      });
    }

    this.broadcast({ type: "decision.created", decision });

    if (decision.priority === "blocking" && this.env.VAPID_PUBLIC_KEY && this.env.VAPID_PRIVATE_KEY) {
      const subs = this.listPushSubscriptions();
      if (subs.length > 0) {
        const pushPromise = notifyBlockingDecision(subs, decision, this.env);
        if (typeof this.ctx.waitUntil === "function") {
          this.ctx.waitUntil(pushPromise);
        } else {
          void pushPromise;
        }
      }
    }

    return jsonResponse({ decision }, 201);
  }

  private handleListDecisions(url: URL): Response {
    const nowIso = new Date().toISOString();
    const nowMs = Date.parse(nowIso);
    this.unsnoozeExpired(nowIso);

    const allDecisions = this.listAllDecisions();
    const allAgents = this.listAllAgents();

    // Compute stats across all decisions (before query filtering)
    let pendingCount = 0;
    let blockingCount = 0;
    let asyncCount = 0;
    let answeredCount = 0;
    const nodDurationsSec: number[] = [];

    const agentPendingMap = new Map<string, number>();
    const agentBlockingMap = new Map<string, number>();

    for (const d of allDecisions) {
      if (d.status === "pending") {
        pendingCount += 1;
        if (d.priority === "blocking") {
          blockingCount += 1;
        } else {
          asyncCount += 1;
        }
        if (d.agent?.agentId) {
          agentPendingMap.set(d.agent.agentId, (agentPendingMap.get(d.agent.agentId) ?? 0) + 1);
          if (d.priority === "blocking") {
            agentBlockingMap.set(d.agent.agentId, (agentBlockingMap.get(d.agent.agentId) ?? 0) + 1);
          }
        }
      } else if (d.status === "answered") {
        answeredCount += 1;
        if (d.answer?.answeredAt) {
          const deltaMs = Date.parse(d.answer.answeredAt) - Date.parse(d.createdAt);
          if (Number.isFinite(deltaMs) && deltaMs >= 0) {
            nodDurationsSec.push(Math.round((deltaMs / 1000) * 10) / 10);
          }
        }
      }
    }

    const stats: InboxStats = {
      pending: pendingCount,
      blocking: blockingCount,
      async: asyncCount,
      answered: answeredCount,
      medianNodSeconds: computeMedian(nodDurationsSec),
    };

    const agents: EnrichedAgent[] = allAgents.map((a) => ({
      ...a,
      pendingCount: agentPendingMap.get(a.agentId) ?? 0,
      blockingCount: agentBlockingMap.get(a.agentId) ?? 0,
    }));

    // Build host summaries grouping known agents + pending decisions by host
    const hostMap = new Map<
      string,
      {
        agentIds: Set<string>;
        waitingCount: number;
        blockingCount: number;
        lastSeenAt: string | null;
      }
    >();

    const ensureHost = (host: string) => {
      let entry = hostMap.get(host);
      if (!entry) {
        entry = {
          agentIds: new Set<string>(),
          waitingCount: 0,
          blockingCount: 0,
          lastSeenAt: null,
        };
        hostMap.set(host, entry);
      }
      return entry;
    };

    for (const a of allAgents) {
      if (!a.host) continue;
      const entry = ensureHost(a.host);
      entry.agentIds.add(a.agentId);
      if (!entry.lastSeenAt || a.lastSeenAt > entry.lastSeenAt) {
        entry.lastSeenAt = a.lastSeenAt;
      }
    }

    for (const d of allDecisions) {
      if (d.status !== "pending") continue;
      const host = d.agent?.host;
      if (!host) continue;
      const entry = ensureHost(host);
      if (d.agent?.agentId) {
        entry.agentIds.add(d.agent.agentId);
      }
      entry.waitingCount += 1;
      if (d.priority === "blocking") {
        entry.blockingCount += 1;
      }
    }

    const hosts: HostSummary[] = [...hostMap.entries()]
      .map(([host, info]) => {
        const lastSeenMs = info.lastSeenAt ? Date.parse(info.lastSeenAt) : NaN;
        const online = Number.isFinite(lastSeenMs) && nowMs - lastSeenMs <= AGENT_ONLINE_WINDOW_MS;
        return {
          host,
          online,
          agentCount: info.agentIds.size,
          waitingCount: info.waitingCount,
          blockingCount: info.blockingCount,
          lastSeenAt: info.lastSeenAt,
        };
      })
      .sort((a, b) => a.host.localeCompare(b.host));

    // Apply filters
    const statusParam = url.searchParams.get("status");
    const priorityParam = url.searchParams.get("priority");
    const hostParam = url.searchParams.get("host");
    const repoParam = url.searchParams.get("repo");
    const qParam = url.searchParams.get("q")?.trim();
    const limitParam = url.searchParams.get("limit");

    let filtered = allDecisions;
    if (statusParam && statusParam !== "all") {
      const allowed = new Set(
        statusParam
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      );
      filtered = filtered.filter((d) => allowed.has(d.status));
    }
    if (priorityParam && priorityParam !== "all") {
      filtered = filtered.filter((d) => d.priority === priorityParam);
    }
    if (hostParam) {
      filtered = filtered.filter((d) => d.agent?.host === hostParam);
    }
    if (repoParam) {
      filtered = filtered.filter((d) => d.agent?.repo === repoParam);
    }
    if (qParam) {
      filtered = filtered.filter((d) => matchesSearch(d, qParam));
    }

    // Sort: answered-only queries sort by updatedAt DESC; otherwise blocking first, then createdAt ASC
    const onlyAnswered = statusParam === "answered";
    filtered = [...filtered].sort((a, b) => {
      if (onlyAnswered) {
        return b.updatedAt.localeCompare(a.updatedAt);
      }
      const aActive = a.status === "pending" || a.status === "snoozed";
      const bActive = b.status === "pending" || b.status === "snoozed";
      if (aActive && bActive) {
        if (a.priority !== b.priority) {
          return a.priority === "blocking" ? -1 : 1;
        }
        return a.createdAt.localeCompare(b.createdAt);
      }
      if (aActive !== bActive) {
        return aActive ? -1 : 1;
      }
      return b.updatedAt.localeCompare(a.updatedAt);
    });

    if (limitParam) {
      const parsed = Number.parseInt(limitParam, 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        filtered = filtered.slice(0, parsed);
      }
    }

    return jsonResponse({ decisions: filtered, agents, hosts, stats });
  }

  private handleGetDecision(id: string): Response {
    this.unsnoozeExpired(new Date().toISOString());
    const decision = this.getDecisionById(id);
    if (!decision) {
      return errorResponse(404, "not_found", `Decision '${id}' not found`);
    }
    return jsonResponse({ decision });
  }

  private async handleAnswerDecision(id: string, request: Request): Promise<Response> {
    this.unsnoozeExpired(new Date().toISOString());
    const existing = this.getDecisionById(id);
    if (!existing) {
      return errorResponse(404, "not_found", `Decision '${id}' not found`);
    }
    if (existing.status === "answered") {
      return errorResponse(409, "already_answered", `Decision '${id}' is already answered`);
    }

    let body: Record<string, unknown> = {};
    try {
      const text = await request.text();
      if (text.trim()) {
        body = JSON.parse(text) as Record<string, unknown>;
      }
    } catch {
      return errorResponse(400, "bad_request", "Invalid JSON body");
    }

    const choiceKeys = Array.isArray(body.choiceKeys)
      ? body.choiceKeys.filter((k): k is string => typeof k === "string")
      : undefined;
    const freeform = typeof body.freeform === "string" ? body.freeform : undefined;
    const pin =
      typeof body.pin === "boolean"
        ? body.pin
        : typeof body.pinToTape === "boolean"
          ? body.pinToTape
          : undefined;
    const pinTtl = typeof body.pinTtl === "string" ? body.pinTtl : undefined;

    const nowIso = new Date().toISOString();
    const answeredBy = request.headers.get("x-nod-auth-subject") ?? "unknown";
    const createdMs = Date.parse(existing.createdAt);
    const resumedMs = Number.isFinite(createdMs) ? Math.max(0, Date.parse(nowIso) - createdMs) : 0;

    const answer: DecisionAnswer = {
      ...(choiceKeys ? { choiceKeys } : {}),
      ...(freeform !== undefined ? { freeform } : {}),
      ...(pin !== undefined ? { pin, pinToTape: pin } : {}),
      ...(pinTtl !== undefined ? { pinTtl } : {}),
      answeredAt: nowIso,
      answeredBy,
      resumedMs,
    };

    this.sql.exec(
      `UPDATE decisions
       SET status = 'answered', snoozed_until = NULL, answer_json = ?, updated_at = ?
       WHERE id = ?`,
      JSON.stringify(answer),
      nowIso,
      id,
    );

    const updated: Decision = {
      ...existing,
      status: "answered",
      snoozedUntil: null,
      answer,
      updatedAt: nowIso,
    };

    if (updated.agent?.agentId) {
      const agentId = updated.agent.agentId;
      const otherPending = this.listAllDecisions().some(
        (d) => d.id !== id && d.status === "pending" && d.agent?.agentId === agentId,
      );
      if (!otherPending) {
        this.sql.exec(
          `UPDATE agents SET status = 'running', last_seen_at = ? WHERE agent_id = ?`,
          nowIso,
          agentId,
        );
      }
    }

    this.broadcast({ type: "decision.answered", decision: updated });
    return jsonResponse({ decision: updated });
  }

  private async handleSnoozeDecision(id: string, request: Request): Promise<Response> {
    this.unsnoozeExpired(new Date().toISOString());
    const existing = this.getDecisionById(id);
    if (!existing) {
      return errorResponse(404, "not_found", `Decision '${id}' not found`);
    }
    if (existing.status === "answered") {
      return errorResponse(409, "already_answered", `Decision '${id}' is already answered`);
    }

    let body: Record<string, unknown> = {};
    try {
      const text = await request.text();
      if (text.trim()) {
        body = JSON.parse(text) as Record<string, unknown>;
      }
    } catch {
      return errorResponse(400, "bad_request", "Invalid JSON body");
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    let snoozedUntil: string;

    if (typeof body.until === "string" && Number.isFinite(Date.parse(body.until))) {
      snoozedUntil = new Date(Date.parse(body.until)).toISOString();
    } else {
      const minutes =
        typeof body.minutes === "number" && Number.isFinite(body.minutes) && body.minutes > 0
          ? body.minutes
          : DEFAULT_SNOOZE_MINUTES;
      snoozedUntil = new Date(nowMs + minutes * 60 * 1000).toISOString();
    }

    this.sql.exec(
      `UPDATE decisions
       SET status = 'snoozed', snoozed_until = ?, updated_at = ?
       WHERE id = ?`,
      snoozedUntil,
      nowIso,
      id,
    );

    const updated: Decision = {
      ...existing,
      status: "snoozed",
      snoozedUntil,
      updatedAt: nowIso,
    };

    this.broadcast({ type: "decision.snoozed", decision: updated });
    return jsonResponse({ decision: updated });
  }

  private async handleAgentHeartbeat(request: Request): Promise<Response> {
    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return errorResponse(400, "bad_request", "Invalid JSON body");
    }

    const agentId = typeof body.agentId === "string" ? body.agentId.trim() : "";
    if (!agentId) {
      return errorResponse(400, "bad_request", "Field 'agentId' is required");
    }

    const nowIso = new Date().toISOString();
    const agent = this.upsertAgent({
      agentId,
      title: typeof body.title === "string" ? body.title : null,
      host: typeof body.host === "string" ? body.host : null,
      serverId: typeof body.serverId === "string" ? body.serverId : null,
      parentAgentId: typeof body.parentAgentId === "string" ? body.parentAgentId : null,
      repo: typeof body.repo === "string" ? body.repo : null,
      branch: typeof body.branch === "string" ? body.branch : null,
      status: typeof body.status === "string" && body.status.trim() ? body.status.trim() : "running",
      nowIso,
    });

    this.broadcast({ type: "agent.heartbeat", agent });
    return jsonResponse({ agent });
  }

  private async handlePushSubscribe(request: Request): Promise<Response> {
    let body: Partial<PushSubscriptionInput>;
    try {
      body = (await request.json()) as Partial<PushSubscriptionInput>;
    } catch {
      return errorResponse(400, "bad_request", "Invalid JSON body");
    }

    const endpoint = typeof body.endpoint === "string" ? body.endpoint.trim() : "";
    const p256dh = typeof body.keys?.p256dh === "string" ? body.keys.p256dh.trim() : "";
    const auth = typeof body.keys?.auth === "string" ? body.keys.auth.trim() : "";

    if (!endpoint || !p256dh || !auth) {
      return errorResponse(
        400,
        "bad_request",
        "Fields 'endpoint', 'keys.p256dh', and 'keys.auth' are required",
      );
    }

    const nowIso = new Date().toISOString();
    const userAgent =
      typeof body.userAgent === "string"
        ? body.userAgent
        : request.headers.get("user-agent") ?? null;

    this.sql.exec(
      `INSERT INTO push_subscriptions (endpoint, p256dh, auth, user_agent, created_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(endpoint) DO UPDATE SET
         p256dh = excluded.p256dh,
         auth = excluded.auth,
         user_agent = excluded.user_agent`,
      endpoint,
      p256dh,
      auth,
      userAgent,
      nowIso,
    );

    return jsonResponse({ ok: true }, 201);
  }
}
