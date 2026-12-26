import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseDiffString } from "../src/diff";
import type { Decision, EnrichedAgent, Env, HostSummary, InboxStats } from "../src/types";

// Mock the Cloudflare Workers runtime module for Node unit tests.
vi.mock("cloudflare:workers", () => {
  return {
    DurableObject: class {
      ctx: DurableObjectState;
      env: Env;
      constructor(ctx: DurableObjectState, env: Env) {
        this.ctx = ctx;
        this.env = env;
      }
    },
  };
});

import { NodHub } from "../src/hub";
import worker from "../src/index";

function createSqliteHarness() {
  const db = new DatabaseSync(":memory:");
  const sql = {
    exec(query: string, ...bindings: unknown[]) {
      const trimmed = query.trim();
      const isSelect = /^SELECT\b/i.test(trimmed);
      if (isSelect) {
        const stmt = db.prepare(trimmed);
        const rows = stmt.all(...(bindings as never[])) as Record<string, unknown>[];
        return {
          toArray: () => rows,
          one: () => rows[0],
        };
      }
      if (bindings.length > 0) {
        const stmt = db.prepare(trimmed);
        stmt.run(...(bindings as never[]));
      } else {
        db.exec(trimmed);
      }
      return {
        toArray: () => [],
        one: () => undefined,
      };
    },
  } as unknown as SqlStorage;

  const sentMessages: string[] = [];
  const sockets: WebSocket[] = [];
  const waitUntilPromises: Promise<unknown>[] = [];

  const mockWs = {
    send: vi.fn((data: string) => {
      sentMessages.push(data);
    }),
    close: vi.fn(),
  } as unknown as WebSocket;
  sockets.push(mockWs);

  const ctx = {
    storage: { sql },
    acceptWebSocket: vi.fn((ws: WebSocket) => {
      sockets.push(ws);
    }),
    getWebSockets: vi.fn(() => sockets),
    waitUntil: vi.fn((p: Promise<unknown>) => {
      waitUntilPromises.push(p);
    }),
  } as unknown as DurableObjectState;

  return { db, ctx, sentMessages, sockets, mockWs, waitUntilPromises };
}

function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    NOD_HUB: {} as DurableObjectNamespace,
    DEV_BYPASS_AUTH: "true",
    ...overrides,
  };
}

describe("parseDiffString", () => {
  it("extracts filename, additions, deletions, and preserves hunk", () => {
    const raw = [
      "diff --git a/src/app.ts b/src/app.ts",
      "--- a/src/app.ts",
      "+++ b/src/app.ts",
      "@@ -1,3 +1,4 @@",
      " const a = 1;",
      "-const b = 2;",
      "+const b = 3;",
      "+const c = 4;",
    ].join("\n");

    expect(parseDiffString(raw)).toEqual({
      file: "src/app.ts",
      added: 2,
      removed: 1,
      hunk: raw,
    });
  });
});

describe("NodHub Durable Object", () => {
  let harness: ReturnType<typeof createSqliteHarness>;
  let hub: NodHub;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-26T10:00:00.000Z"));
    harness = createSqliteHarness();
    hub = new NodHub(harness.ctx, makeEnv());
  });

  afterEach(() => {
    vi.useRealTimers();
    harness.db.close();
  });

  it("handles /.well-known/health publicly even when auth is enabled", async () => {
    const res = await worker.fetch(
      new Request("https://nod.example.com/.well-known/health"),
      makeEnv({ DEV_BYPASS_AUTH: "false" }),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; service: string; version: string; time: string };
    expect(body.ok).toBe(true);
    expect(body.service).toBe("nod");
    expect(body.version).toBe("0.1.0");
    expect(typeof body.time).toBe("string");
  });

  it("creates decisions, normalizes diff strings, upserts agent, and broadcasts", async () => {
    const createRes = await hub.fetch(
      new Request("https://nod.example.com/v1/decisions", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          question: "Ship migration v2?",
          priority: "blocking",
          options: [
            { key: "yes", label: "Ship it", recommended: true },
            { key: "no", label: "Hold" },
          ],
          context: {
            diff: "--- a/db/schema.sql\n+++ b/db/schema.sql\n-old\n+new\n+more",
          },
          agent: {
            agentId: "ag_1",
            title: "DB Migrator",
            host: "ci-01",
            repo: "acme/nod",
            branch: "feat/schema",
          },
        }),
      }),
    );

    expect(createRes.status).toBe(201);
    const { decision } = (await createRes.json()) as { decision: Decision };
    expect(decision.id).toMatch(/^dec_[0-9a-f]{12}$/);
    expect(decision.status).toBe("pending");
    expect(decision.kind).toBe("choice");
    expect(decision.priority).toBe("blocking");
    expect(decision.wakePaseo).toBe(true);
    expect(decision.context.diff).toEqual({
      file: "db/schema.sql",
      added: 2,
      removed: 1,
      hunk: "--- a/db/schema.sql\n+++ b/db/schema.sql\n-old\n+new\n+more",
    });

    expect(harness.sentMessages.length).toBeGreaterThanOrEqual(1);
    const event = JSON.parse(harness.sentMessages[0]) as { type: string; decision: Decision };
    expect(event.type).toBe("decision.created");
    expect(event.decision.id).toBe(decision.id);
  });

  it("defaults kind to freeform when no options are provided", async () => {
    const res = await hub.fetch(
      new Request("https://nod.example.com/v1/decisions", {
        method: "POST",
        body: JSON.stringify({ question: "What should the copy say?" }),
      }),
    );
    expect(res.status).toBe(201);
    const { decision } = (await res.json()) as { decision: Decision };
    expect(decision.kind).toBe("freeform");
    expect(decision.priority).toBe("async");
  });

  it("lists decisions with sorting, filters, enriched agents, host summaries, and stats", async () => {
    // Async created first
    await hub.fetch(
      new Request("https://nod.example.com/v1/decisions", {
        method: "POST",
        body: JSON.stringify({
          question: "Async question",
          priority: "async",
          agent: { agentId: "ag_async", host: "laptop", repo: "acme/nod" },
        }),
      }),
    );

    vi.setSystemTime(new Date("2026-12-26T10:01:00.000Z"));
    // Blocking created later (should sort first!)
    const blockingCreate = await hub.fetch(
      new Request("https://nod.example.com/v1/decisions", {
        method: "POST",
        body: JSON.stringify({
          question: "Blocking deploy check",
          priority: "blocking",
          agent: { agentId: "ag_block", host: "ci-01", repo: "acme/acme-api" },
        }),
      }),
    );
    const { decision: blockingDec } = (await blockingCreate.json()) as { decision: Decision };

    // Answer a third decision after 30s to populate medianNodSeconds
    vi.setSystemTime(new Date("2026-12-26T10:02:00.000Z"));
    const ansCreate = await hub.fetch(
      new Request("https://nod.example.com/v1/decisions", {
        method: "POST",
        body: JSON.stringify({ question: "Quick confirm?" }),
      }),
    );
    const { decision: ansDec } = (await ansCreate.json()) as { decision: Decision };
    vi.setSystemTime(new Date("2026-12-26T10:02:30.000Z"));
    await hub.fetch(
      new Request(`https://nod.example.com/v1/decisions/${ansDec.id}/answer`, {
        method: "POST",
        headers: { "x-nod-auth-subject": "user@example.com" },
        body: JSON.stringify({ choiceKeys: ["yes"], pinToTape: true }),
      }),
    );

    const listRes = await hub.fetch(
      new Request("https://nod.example.com/v1/decisions?status=pending"),
    );
    expect(listRes.status).toBe(200);
    const data = (await listRes.json()) as {
      decisions: Decision[];
      agents: EnrichedAgent[];
      hosts: HostSummary[];
      stats: InboxStats;
    };

    expect(data.decisions.map((d) => d.id)[0]).toBe(blockingDec.id);
    expect(data.decisions).toHaveLength(2);
    expect(data.stats).toEqual({
      pending: 2,
      blocking: 1,
      async: 1,
      answered: 1,
      medianNodSeconds: 30,
    });

    const macMini = data.hosts.find((h) => h.host === "ci-01");
    expect(macMini).toMatchObject({
      host: "ci-01",
      online: true,
      agentCount: 1,
      waitingCount: 1,
      blockingCount: 1,
    });

    const blockAgent = data.agents.find((a) => a.agentId === "ag_block");
    expect(blockAgent?.pendingCount).toBe(1);
    expect(blockAgent?.blockingCount).toBe(1);

    // Search & host filters
    const filteredRes = await hub.fetch(
      new Request("https://nod.example.com/v1/decisions?host=laptop&q=async"),
    );
    const filteredData = (await filteredRes.json()) as { decisions: Decision[] };
    expect(filteredData.decisions).toHaveLength(1);
    expect(filteredData.decisions[0].question).toBe("Async question");
  });

  it("snoozes decisions and auto-unsnoozes when snoozedUntil expires", async () => {
    const createRes = await hub.fetch(
      new Request("https://nod.example.com/v1/decisions", {
        method: "POST",
        body: JSON.stringify({ question: "Snooze me" }),
      }),
    );
    const { decision } = (await createRes.json()) as { decision: Decision };

    const snoozeRes = await hub.fetch(
      new Request(`https://nod.example.com/v1/decisions/${decision.id}/snooze`, {
        method: "POST",
        body: JSON.stringify({ minutes: 10 }),
      }),
    );
    expect(snoozeRes.status).toBe(200);
    const { decision: snoozed } = (await snoozeRes.json()) as { decision: Decision };
    expect(snoozed.status).toBe("snoozed");
    expect(snoozed.snoozedUntil).toBe("2026-12-26T10:10:00.000Z");

    // Advance 9 minutes -> still snoozed
    vi.setSystemTime(new Date("2026-12-26T10:09:00.000Z"));
    const stillRes = await hub.fetch(new Request(`https://nod.example.com/v1/decisions/${decision.id}`));
    const { decision: stillSnoozed } = (await stillRes.json()) as { decision: Decision };
    expect(stillSnoozed.status).toBe("snoozed");

    // Advance past 10 minutes -> auto-unsnoozed to pending
    vi.setSystemTime(new Date("2026-12-26T10:10:01.000Z"));
    const backRes = await hub.fetch(new Request(`https://nod.example.com/v1/decisions/${decision.id}`));
    const { decision: unsnoozed } = (await backRes.json()) as { decision: Decision };
    expect(unsnoozed.status).toBe("pending");
    expect(unsnoozed.snoozedUntil).toBeNull();
  });

  it("answers a decision, updates agent status to running, and rejects double-answer with 409", async () => {
    const createRes = await hub.fetch(
      new Request("https://nod.example.com/v1/decisions", {
        method: "POST",
        body: JSON.stringify({
          question: "Continue?",
          agent: { agentId: "ag_run", host: "worker-01" },
        }),
      }),
    );
    const { decision } = (await createRes.json()) as { decision: Decision };

    vi.setSystemTime(new Date("2026-12-26T10:00:05.000Z"));
    const answerRes = await hub.fetch(
      new Request(`https://nod.example.com/v1/decisions/${decision.id}/answer`, {
        method: "POST",
        headers: { "x-nod-auth-subject": "user@example.com" },
        body: JSON.stringify({ choiceKeys: ["ok"], freeform: "go ahead" }),
      }),
    );
    expect(answerRes.status).toBe(200);
    const { decision: answered } = (await answerRes.json()) as { decision: Decision };
    expect(answered.status).toBe("answered");
    expect(answered.answer).toMatchObject({
      choiceKeys: ["ok"],
      freeform: "go ahead",
      answeredBy: "user@example.com",
      resumedMs: 5000,
    });

    const listData = (await (
      await hub.fetch(new Request("https://nod.example.com/v1/decisions"))
    ).json()) as { agents: EnrichedAgent[] };
    const agent = listData.agents.find((a) => a.agentId === "ag_run");
    expect(agent?.status).toBe("running");

    const dupRes = await hub.fetch(
      new Request(`https://nod.example.com/v1/decisions/${decision.id}/answer`, {
        method: "POST",
        body: JSON.stringify({ choiceKeys: ["ok"] }),
      }),
    );
    expect(dupRes.status).toBe(409);
  });

  it("handles agent heartbeat, push subscribe, vapid-public-key, and ws ping/pong", async () => {
    const hbRes = await hub.fetch(
      new Request("https://nod.example.com/v1/agents/heartbeat", {
        method: "POST",
        body: JSON.stringify({
          agentId: "ag_hb",
          title: "Builder",
          host: "laptop",
          serverId: "srv_1",
          repo: "acme/nod",
          branch: "main",
          status: "running",
        }),
      }),
    );
    expect(hbRes.status).toBe(200);
    const hbData = (await hbRes.json()) as { agent: { agentId: string; status: string } };
    expect(hbData.agent.agentId).toBe("ag_hb");
    expect(hbData.agent.status).toBe("running");

    const subRes = await hub.fetch(
      new Request("https://nod.example.com/v1/push/subscribe", {
        method: "POST",
        body: JSON.stringify({
          endpoint: "https://push.example.com/sub/1",
          keys: { p256dh: "pub123", auth: "auth123" },
          userAgent: "NodTest/1.0",
        }),
      }),
    );
    expect(subRes.status).toBe(201);
    expect(await subRes.json()).toEqual({ ok: true });

    const vapidRes = await hub.fetch(
      new Request("https://nod.example.com/v1/push/vapid-public-key"),
    );
    expect(vapidRes.status).toBe(200);
    expect(await vapidRes.json()).toEqual({ publicKey: null });

    // Test WebSocket Hibernation ping -> pong
    await hub.webSocketMessage(harness.mockWs, JSON.stringify({ type: "ping" }));
    const pong = JSON.parse(harness.sentMessages[harness.sentMessages.length - 1]) as {
      type: string;
    };
    expect(pong.type).toBe("pong");
  });

  it("accepts generic wake and pin aliases alongside wakePaseo and pinToTape", async () => {
    const createRes = await hub.fetch(
      new Request("https://nod.example.com/v1/decisions", {
        method: "POST",
        body: JSON.stringify({ question: "Use generic aliases?", wake: false }),
      }),
    );
    expect(createRes.status).toBe(201);
    const { decision } = (await createRes.json()) as { decision: Decision };
    expect(decision.wake).toBe(false);
    expect(decision.wakePaseo).toBe(false);

    const answerRes = await hub.fetch(
      new Request(`https://nod.example.com/v1/decisions/${decision.id}/answer`, {
        method: "POST",
        body: JSON.stringify({ freeform: "yes", pin: true }),
      }),
    );
    expect(answerRes.status).toBe(200);
    const { decision: answered } = (await answerRes.json()) as { decision: Decision };
    expect(answered.answer?.pin).toBe(true);
    expect(answered.answer?.pinToTape).toBe(true);
  });

  it("returns 404 for unknown decision ids", async () => {
    const res = await hub.fetch(new Request("https://nod.example.com/v1/decisions/dec_missing"));
    expect(res.status).toBe(404);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe("not_found");
  });
});
