import type {
  AgentNode,
  AnswerPayload,
  Decision,
  DecisionAnswer,
  DecisionDiff,
  DecisionLink,
  DecisionMetaItem,
  DecisionOption,
  HostInfo,
  LineageNode,
  PinTtl,
} from '../types';

type RawObj = Record<string, unknown>;

function asStr(v: unknown, fallback = ''): string {
  return typeof v === 'string' ? v : fallback;
}

function asNum(v: unknown): number | undefined {
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

function parseDiff(raw: unknown): DecisionDiff | undefined {
  if (!raw) return undefined;
  if (typeof raw === 'string') {
    const lines = raw.split('\n');
    let added = 0;
    let removed = 0;
    for (const line of lines) {
      if (line.startsWith('+') && !line.startsWith('+++')) added++;
      if (line.startsWith('-') && !line.startsWith('---')) removed++;
    }
    return { file: 'diff', added, removed, lines: raw };
  }
  if (typeof raw === 'object') {
    const o = raw as RawObj;
    const lines = asStr(o.lines ?? o.patch ?? o.content);
    let added = asNum(o.added) ?? 0;
    let removed = asNum(o.removed) ?? 0;
    if (added === 0 && removed === 0 && lines) {
      for (const line of lines.split('\n')) {
        if (line.startsWith('+') && !line.startsWith('+++')) added++;
        if (line.startsWith('-') && !line.startsWith('---')) removed++;
      }
    }
    return {
      file: asStr(o.file ?? o.path, 'diff'),
      added,
      removed,
      startLine: asNum(o.startLine ?? o.start_line),
      lines,
    };
  }
  return undefined;
}

function parseMeta(raw: unknown): DecisionMetaItem[] | undefined {
  if (!raw) return undefined;
  if (Array.isArray(raw)) {
    const items: DecisionMetaItem[] = [];
    for (const entry of raw) {
      if (entry && typeof entry === 'object') {
        const o = entry as RawObj;
        const label = asStr(o.label ?? o.key);
        const value = asStr(o.value);
        const toneRaw = asStr(o.tone);
        const tone = toneRaw === 'ok' || toneRaw === 'bad' ? toneRaw : 'default';
        if (label) items.push({ label, value, tone });
      }
    }
    return items.length > 0 ? items : undefined;
  }
  if (typeof raw === 'object') {
    const items: DecisionMetaItem[] = [];
    for (const [k, v] of Object.entries(raw as RawObj)) {
      if (v === null || v === undefined) continue;
      items.push({ label: k, value: String(v), tone: 'default' });
    }
    return items.length > 0 ? items : undefined;
  }
  return undefined;
}

function parseOptions(raw: unknown): DecisionOption[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((item, idx) => {
    if (typeof item === 'string') {
      const key = String.fromCharCode(65 + idx);
      return { id: item, key, label: item };
    }
    const o = (item ?? {}) as RawObj;
    const key = asStr(o.key, String.fromCharCode(65 + idx));
    const label = asStr(o.label ?? o.title, key);
    return {
      id: asStr(o.id, key.toLowerCase()),
      key,
      label,
      shortLabel: asStr(o.shortLabel ?? o.short_label) || undefined,
      description: asStr(o.description ?? o.desc) || undefined,
      recommended: Boolean(o.recommended ?? o.rec),
    };
  });
}

function parseLineage(raw: unknown, fallbackHost: string, fallbackAgent: string, fallbackBranch: string, blocking: boolean): LineageNode[] {
  if (Array.isArray(raw) && raw.length > 0) {
    return raw.map((item, idx, arr) => {
      if (typeof item === 'string') {
        return {
          name: item,
          status: idx === arr.length - 1 ? 'waiting' : 'running',
        };
      }
      const o = (item ?? {}) as RawObj;
      const statusRaw = asStr(o.status);
      const status =
        statusRaw === 'waiting' || statusRaw === 'idle' || statusRaw === 'running'
          ? statusRaw
          : idx === arr.length - 1 && blocking
            ? 'waiting'
            : 'running';
      return {
        name: asStr(o.name ?? o.label, 'Agent'),
        host: asStr(o.host) || undefined,
        branch: asStr(o.branch) || undefined,
        status,
        agentId: asStr(o.agentId ?? o.agent_id) || undefined,
      };
    });
  }
  return [
    {
      name: fallbackAgent,
      host: fallbackHost,
      branch: fallbackBranch,
      status: 'waiting',
    },
  ];
}

function parseLinks(raw: unknown): DecisionLink[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const links: DecisionLink[] = [];
  for (const item of raw) {
    if (typeof item === 'string' && /^https?:\/\//i.test(item)) {
      links.push({ url: item });
    } else if (item && typeof item === 'object') {
      const o = item as RawObj;
      const url = asStr(o.url ?? o.href);
      if (url) {
        links.push({ label: asStr(o.label ?? o.title) || undefined, url });
      }
    }
  }
  return links.length > 0 ? links : undefined;
}

function parseAnswer(raw: unknown): DecisionAnswer | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const o = raw as RawObj;
  const ttlRaw = asStr(o.pinTtl ?? o.pin_ttl);
  const pinTtl: PinTtl | undefined =
    ttlRaw === '2d' || ttlRaw === '7d' || ttlRaw === 'forever' ? ttlRaw : undefined;
  return {
    optionId: asStr(o.optionId ?? o.option_id) || undefined,
    optionKey: asStr(o.optionKey ?? o.option_key) || undefined,
    label: asStr(o.label) || undefined,
    text: asStr(o.text ?? o.freeform) || undefined,
    pinned: Boolean(o.pinned ?? o.pin),
    pinTtl,
    answeredBy: asStr(o.answeredBy ?? o.answered_by) || undefined,
  };
}

export function normalizeDecision(raw: unknown): Decision {
  const o = (raw ?? {}) as RawObj;
  const host = asStr(o.host, 'local');
  const repo = asStr(o.repo, 'workspace');
  const branch = asStr(o.branch, 'main');
  const agentName = asStr(o.agentName ?? o.agent_name ?? o.agent, 'Agent');
  const blocking =
    typeof o.blocking === 'boolean'
      ? o.blocking
      : asStr(o.priority ?? o.urgency).toLowerCase() === 'blocking';

  const statusRaw = asStr(o.status, 'pending').toLowerCase();
  const status =
    statusRaw === 'answered' || statusRaw === 'snoozed' || statusRaw === 'expired'
      ? statusRaw
      : 'pending';

  const ctxRaw = (o.context ?? {}) as RawObj;
  const diff = parseDiff(ctxRaw.diff ?? o.diff);
  const meta = parseMeta(ctxRaw.meta ?? o.meta);
  const payload = ctxRaw.payload ?? o.payload;
  const links = parseLinks(ctxRaw.links ?? o.links);

  const options = parseOptions(o.options);
  const lineage = parseLineage(o.lineage, host, agentName, branch, blocking);

  return {
    id: asStr(o.id, crypto.randomUUID()),
    question: asStr(o.question ?? o.title, 'Agent needs a decision'),
    blocking,
    status,
    kind:
      o.kind === 'approve' || o.kind === 'freeform' || o.kind === 'choice'
        ? o.kind
        : options.length === 2 &&
            options.some((opt) => /approve/i.test(opt.label)) &&
            options.some((opt) => /hold|deny|reject/i.test(opt.label))
          ? 'approve'
          : options.length > 0
            ? 'choice'
            : 'freeform',
    createdAt: asStr(o.createdAt ?? o.created_at, new Date().toISOString()),
    snoozedUntil: asStr(o.snoozedUntil ?? o.snoozed_until) || undefined,
    answeredAt: asStr(o.answeredAt ?? o.answered_at) || undefined,
    resumedMs: asNum(o.resumedMs ?? o.resumed_ms),
    host,
    repo,
    branch,
    agentId: asStr(o.agentId ?? o.agent_id) || undefined,
    agentName,
    serverId: asStr(o.serverId ?? o.server_id) || undefined,
    lineage,
    options,
    context: diff || meta || payload !== undefined || links ? { diff, meta, payload, links } : undefined,
    answer: parseAnswer(o.answer),
  };
}

export function normalizeAgent(raw: unknown): AgentNode {
  const o = (raw ?? {}) as RawObj;
  const statusRaw = asStr(o.status, 'running').toLowerCase();
  const status =
    statusRaw === 'waiting' || statusRaw === 'idle' || statusRaw === 'running'
      ? statusRaw
      : 'running';
  return {
    id: asStr(o.id ?? o.agentId ?? o.agent_id, crypto.randomUUID()),
    name: asStr(o.name ?? o.agentName ?? o.agent_name, 'Agent'),
    host: asStr(o.host, 'local'),
    repo: asStr(o.repo) || undefined,
    branch: asStr(o.branch) || undefined,
    parentId: asStr(o.parentId ?? o.parent_id) || undefined,
    depth: asNum(o.depth),
    status,
    lastSeen: asStr(o.lastSeen ?? o.last_seen) || undefined,
    serverId: asStr(o.serverId ?? o.server_id) || undefined,
  };
}

function normalizeHostInfo(raw: unknown): HostInfo | null {
  if (typeof raw === 'string' && raw.trim()) {
    return { host: raw.trim(), status: 'online' };
  }
  if (raw && typeof raw === 'object') {
    const o = raw as RawObj;
    const host = asStr(o.host ?? o.name ?? o.id);
    if (!host) return null;
    const s = asStr(o.status, 'online').toLowerCase();
    const status = s === 'waiting' || s === 'idle' ? s : 'online';
    return { host, status };
  }
  return null;
}

export async function fetchDecisions(): Promise<{
  decisions: Decision[];
  agents: AgentNode[];
  hosts: HostInfo[];
}> {
  const res = await fetch('/v1/decisions', {
    headers: { Accept: 'application/json' },
  });
  if (!res.ok) {
    throw new Error(`GET /v1/decisions failed (${res.status})`);
  }
  const data: unknown = await res.json();
  if (Array.isArray(data)) {
    return { decisions: data.map(normalizeDecision), agents: [], hosts: [] };
  }
  const o = (data ?? {}) as RawObj;
  const rawDecisions = Array.isArray(o.decisions) ? o.decisions : Array.isArray(o.items) ? o.items : [];
  const rawAgents = Array.isArray(o.agents) ? o.agents : [];
  const rawHosts = Array.isArray(o.hosts) ? o.hosts : [];
  const hosts = rawHosts.map(normalizeHostInfo).filter((h): h is HostInfo => h !== null);
  return {
    decisions: rawDecisions.map(normalizeDecision),
    agents: rawAgents.map(normalizeAgent),
    hosts,
  };
}

export async function answerDecision(id: string, payload: AnswerPayload): Promise<DecisionAnswer | undefined> {
  const res = await fetch(`/v1/decisions/${encodeURIComponent(id)}/answer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(payload),
  });
  if (!res.ok) {
    throw new Error(`POST /v1/decisions/${id}/answer failed (${res.status})`);
  }
  try {
    const data = (await res.json()) as RawObj;
    return parseAnswer(data.answer ?? data);
  } catch {
    return undefined;
  }
}

export async function snoozeDecision(id: string, minutes = 15): Promise<{ snoozedUntil: string }> {
  const res = await fetch(`/v1/decisions/${encodeURIComponent(id)}/snooze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ minutes }),
  });
  if (!res.ok) {
    throw new Error(`POST /v1/decisions/${id}/snooze failed (${res.status})`);
  }
  const fallback = new Date(Date.now() + minutes * 60_000).toISOString();
  try {
    const data = (await res.json()) as RawObj;
    return {
      snoozedUntil: asStr(data.snoozedUntil ?? data.snoozed_until, fallback),
    };
  } catch {
    return { snoozedUntil: fallback };
  }
}

export async function fetchVapidPublicKey(): Promise<string | null> {
  try {
    const res = await fetch('/v1/push/vapid-public-key', {
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) return null;
    const data = (await res.json()) as RawObj;
    const key = asStr(data.publicKey ?? data.public_key ?? data.key);
    return key || null;
  } catch {
    return null;
  }
}

export async function registerPushSubscription(sub: PushSubscriptionJSON): Promise<void> {
  const res = await fetch('/v1/push/subscribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(sub),
  });
  if (!res.ok) {
    throw new Error(`POST /v1/push/subscribe failed (${res.status})`);
  }
}
