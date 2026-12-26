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

function asObj(v: unknown): RawObj | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as RawObj) : null;
}

function asNonEmptyStr(v: unknown): string | undefined {
  return typeof v === 'string' && v.trim() ? v : undefined;
}

function parseLineage(raw: unknown, fallbackHost: string, fallbackAgent: string, fallbackBranch: string, blocking: boolean): LineageNode[] {
  if (typeof raw === 'string' && raw.trim()) {
    const parts = raw
      .split(/\s*(?:>|→|›)\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length > 0) {
      return parts.map((name, idx, arr) => ({
        name,
        host: idx === 0 ? fallbackHost : undefined,
        branch: idx === arr.length - 1 ? fallbackBranch : undefined,
        status: idx === arr.length - 1 && blocking ? 'waiting' : 'running',
      }));
    }
  }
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
  const rawChoiceKeys = o.choiceKeys ?? o.choice_keys;
  const choiceKeys = Array.isArray(rawChoiceKeys)
    ? rawChoiceKeys.filter((k): k is string => typeof k === 'string' && k.length > 0)
    : undefined;
  const explicitOptionKey = asStr(o.optionKey ?? o.option_key) || undefined;
  return {
    optionId: asStr(o.optionId ?? o.option_id) || undefined,
    optionKey: explicitOptionKey ?? (choiceKeys && choiceKeys.length > 0 ? choiceKeys.join(', ') : undefined),
    choiceKeys: choiceKeys && choiceKeys.length > 0 ? choiceKeys : undefined,
    label: asStr(o.label) || undefined,
    text: asStr(o.text ?? o.freeform) || undefined,
    pinned: Boolean(o.pinned ?? o.pin ?? o.pinToTape ?? o.pin_to_tape),
    pinTtl,
    answeredBy: asStr(o.answeredBy ?? o.answered_by) || undefined,
  };
}

export function normalizeDecision(raw: unknown): Decision {
  const o = (raw ?? {}) as RawObj;
  const agentObj = asObj(o.agent);
  const host = asNonEmptyStr(o.host) ?? asNonEmptyStr(agentObj?.host) ?? 'local';
  const repo = asNonEmptyStr(o.repo) ?? asNonEmptyStr(agentObj?.repo) ?? 'workspace';
  const branch = asNonEmptyStr(o.branch) ?? asNonEmptyStr(agentObj?.branch) ?? 'main';
  const agentId =
    asNonEmptyStr(o.agentId) ??
    asNonEmptyStr(o.agent_id) ??
    asNonEmptyStr(agentObj?.agentId) ??
    asNonEmptyStr(agentObj?.agent_id);
  const serverId =
    asNonEmptyStr(o.serverId) ??
    asNonEmptyStr(o.server_id) ??
    asNonEmptyStr(agentObj?.serverId) ??
    asNonEmptyStr(agentObj?.server_id);
  const agentName =
    asNonEmptyStr(o.agentName) ??
    asNonEmptyStr(o.agent_name) ??
    asNonEmptyStr(agentObj?.title) ??
    asNonEmptyStr(agentObj?.name) ??
    (typeof o.agent === 'string' ? asNonEmptyStr(o.agent) : undefined) ??
    agentId ??
    'Agent';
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
  const lineage = parseLineage(o.lineage ?? agentObj?.lineage, host, agentName, branch, blocking);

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
    agentId,
    agentName,
    serverId,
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
    name: asNonEmptyStr(o.name) ?? asNonEmptyStr(o.agentName) ?? asNonEmptyStr(o.agent_name) ?? asNonEmptyStr(o.title) ?? asNonEmptyStr(o.agentId) ?? 'Agent',
    host: asNonEmptyStr(o.host) ?? 'local',
    repo: asNonEmptyStr(o.repo),
    branch: asNonEmptyStr(o.branch),
    parentId: asNonEmptyStr(o.parentId) ?? asNonEmptyStr(o.parent_id) ?? asNonEmptyStr(o.parentAgentId) ?? asNonEmptyStr(o.parent_agent_id),
    depth: asNum(o.depth),
    status,
    lastSeen: asNonEmptyStr(o.lastSeen) ?? asNonEmptyStr(o.last_seen) ?? asNonEmptyStr(o.lastSeenAt) ?? asNonEmptyStr(o.last_seen_at),
    serverId: asNonEmptyStr(o.serverId) ?? asNonEmptyStr(o.server_id),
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
  const choiceKeys =
    payload.choiceKeys && payload.choiceKeys.length > 0
      ? payload.choiceKeys
      : payload.optionKey
        ? [payload.optionKey]
        : undefined;
  const body: Record<string, unknown> = {
    ...(choiceKeys ? { choiceKeys } : {}),
    ...(payload.text !== undefined && payload.text !== '' ? { freeform: payload.text } : {}),
    ...(payload.pin !== undefined ? { pin: payload.pin, pinToTape: payload.pin } : {}),
    ...(payload.pinTtl !== undefined ? { pinTtl: payload.pinTtl } : {}),
  };
  const res = await fetch(`/v1/decisions/${encodeURIComponent(id)}/answer`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(`POST /v1/decisions/${id}/answer failed (${res.status})`);
  }
  try {
    const data = (await res.json()) as RawObj;
    const dec = asObj(data.decision);
    return parseAnswer(dec?.answer ?? data.answer ?? data);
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
