import type { WsEvent, WsState } from '../types';
import { normalizeAgent, normalizeDecision } from './api';

export interface NodSocketOptions {
  onEvent: (event: WsEvent) => void;
  onStateChange: (state: WsState) => void;
}

export class NodSocket {
  private ws: WebSocket | null = null;
  private closedByUser = false;
  private attempt = 0;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private readonly opts: NodSocketOptions;

  constructor(opts: NodSocketOptions) {
    this.opts = opts;
  }

  connect(): void {
    this.closedByUser = false;
    this.open();
  }

  disconnect(): void {
    this.closedByUser = true;
    this.clearTimers();
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onmessage = null;
      this.ws.onclose = null;
      this.ws.onerror = null;
      this.ws.close();
      this.ws = null;
    }
    this.opts.onStateChange('disconnected');
  }

  private clearTimers(): void {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  private open(): void {
    if (this.closedByUser) return;
    this.opts.onStateChange('connecting');

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${protocol}//${window.location.host}/v1/ws`;

    let socket: WebSocket;
    try {
      socket = new WebSocket(url);
    } catch {
      this.scheduleReconnect();
      return;
    }

    this.ws = socket;

    socket.onopen = () => {
      this.attempt = 0;
      this.opts.onStateChange('connected');
      this.pingTimer = window.setInterval(() => {
        if (this.ws?.readyState === WebSocket.OPEN) {
          this.ws.send(JSON.stringify({ type: 'ping' }));
        }
      }, 25_000);
    };

    socket.onmessage = (msg) => {
      if (typeof msg.data !== 'string') return;
      try {
        const raw = JSON.parse(msg.data) as Record<string, unknown>;
        const type = typeof raw.type === 'string' ? raw.type : '';
        if (type === 'decision.created' && raw.decision) {
          this.opts.onEvent({ type: 'decision.created', decision: normalizeDecision(raw.decision) });
        } else if (type === 'decision.answered') {
          this.opts.onEvent({
            type: 'decision.answered',
            decisionId: String(raw.decisionId ?? raw.decision_id ?? raw.id ?? ''),
            answeredAt: typeof raw.answeredAt === 'string' ? raw.answeredAt : typeof raw.answered_at === 'string' ? raw.answered_at : undefined,
            resumedMs: typeof raw.resumedMs === 'number' ? raw.resumedMs : typeof raw.resumed_ms === 'number' ? raw.resumed_ms : undefined,
            decision: raw.decision ? normalizeDecision(raw.decision) : undefined,
          });
        } else if (type === 'decision.snoozed') {
          this.opts.onEvent({
            type: 'decision.snoozed',
            decisionId: String(raw.decisionId ?? raw.decision_id ?? raw.id ?? ''),
            snoozedUntil: String(raw.snoozedUntil ?? raw.snoozed_until ?? new Date(Date.now() + 900_000).toISOString()),
            decision: raw.decision ? normalizeDecision(raw.decision) : undefined,
          });
        } else if (type === 'agent.heartbeat' && raw.agent) {
          this.opts.onEvent({ type: 'agent.heartbeat', agent: normalizeAgent(raw.agent) });
        } else if (type === 'pong') {
          this.opts.onEvent({ type: 'pong' });
        }
      } catch {
        // Ignore malformed messages
      }
    };

    socket.onclose = () => {
      this.clearTimers();
      this.ws = null;
      this.opts.onStateChange('disconnected');
      this.scheduleReconnect();
    };

    socket.onerror = () => {
      // onclose will handle reconnect
    };
  }

  private scheduleReconnect(): void {
    if (this.closedByUser) return;
    const delay = Math.min(30_000, 1000 * 2 ** Math.min(this.attempt, 5));
    this.attempt += 1;
    this.reconnectTimer = window.setTimeout(() => this.open(), delay);
  }
}
