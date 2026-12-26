import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AgentNode, AnswerPayload, Decision, HostInfo, WsState } from './types';
import { answerDecision, fetchDecisions, snoozeDecision } from './lib/api';
import { createDemoData } from './lib/demo';
import { enablePushNotifications, getPushStatus } from './lib/push';
import { buildHostGroups } from './lib/tree';
import { NodSocket } from './lib/ws';
import { DesktopCockpit, type DesktopNav } from './components/DesktopCockpit';
import { MobileAgents } from './components/MobileAgents';
import { MobileDetail } from './components/MobileDetail';
import { MobileInbox } from './components/MobileInbox';
import { MobileLog } from './components/MobileLog';
import { Toast, type ToastMessage } from './components/Toast';
import { AgentsIcon, InboxIcon, LogIcon } from './components/Icons';

type MobileTab = 'inbox' | 'agents' | 'log';

function useIsDesktop(): boolean {
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' ? window.matchMedia('(min-width: 960px)').matches : true
  );

  useEffect(() => {
    const mq = window.matchMedia('(min-width: 960px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return isDesktop;
}

export function App() {
  const isDesktop = useIsDesktop();
  const urlParams = useMemo(() => new URLSearchParams(window.location.search), []);
  const demoRequested = urlParams.get('demo') === '1';
  const initialDecisionParam = urlParams.get('decision');

  const [decisions, setDecisions] = useState<Decision[]>([]);
  const [agents, setAgents] = useState<AgentNode[]>([]);
  const [hosts, setHosts] = useState<HostInfo[]>([]);
  const [isDemo, setIsDemo] = useState(demoRequested);
  const [wsState, setWsState] = useState<WsState>('connecting');
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [toast, setToast] = useState<ToastMessage | null>(null);
  const [pushAvailable, setPushAvailable] = useState(false);

  // Navigation & selection
  const [desktopNav, setDesktopNav] = useState<DesktopNav>('inbox');
  const [mobileTab, setMobileTab] = useState<MobileTab>('inbox');
  const [mobileFilterMode, setMobileFilterMode] = useState<'blocking' | 'all'>('all');
  const [mobileDetailId, setMobileDetailId] = useState<string | null>(initialDecisionParam);
  const [selectedId, setSelectedId] = useState<string | null>(initialDecisionParam);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeHostFilter, setActiveHostFilter] = useState<string | null>(null);
  const [activeAgentFilter, setActiveAgentFilter] = useState<string | null>(null);

  const toastIdRef = useRef(0);
  const toastTimerRef = useRef<number | null>(null);

  const showToast = useCallback((text: string, tone: ToastMessage['tone'] = 'default') => {
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    const id = ++toastIdRef.current;
    setToast({ id, text, tone });
    toastTimerRef.current = window.setTimeout(() => {
      setToast((curr) => (curr?.id === id ? null : curr));
    }, 3000);
  }, []);

  const loadDemo = useCallback(() => {
    const demo = createDemoData();
    setDecisions(demo.decisions);
    setAgents(demo.agents);
    setHosts(demo.hosts);
    setIsDemo(true);
    setSelectedId(demo.decisions[0]?.id ?? null);
    showToast('Loaded demo data', 'ok');
  }, [showToast]);

  // Live 1s timer tick for elapsed counters
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // Push availability check
  useEffect(() => {
    getPushStatus()
      .then((status) => setPushAvailable(status === 'prompt'))
      .catch(() => setPushAvailable(false));
  }, []);

  const handleEnablePush = useCallback(async () => {
    try {
      const ok = await enablePushNotifications();
      if (ok) {
        setPushAvailable(false);
        showToast('Push notifications enabled', 'ok');
      } else {
        showToast('Could not enable push notifications', 'error');
      }
    } catch {
      showToast('Failed to subscribe to push', 'error');
    }
  }, [showToast]);

  // Initial fetch + demo mode
  useEffect(() => {
    if (demoRequested) {
      const demo = createDemoData();
      setDecisions(demo.decisions);
      setAgents(demo.agents);
      setHosts(demo.hosts);
      setWsState('connected');
      if (!selectedId) setSelectedId(demo.decisions[0]?.id ?? null);
      return;
    }

    let cancelled = false;
    fetchDecisions()
      .then(({ decisions: d, agents: a, hosts: h }) => {
        if (cancelled) return;
        setDecisions(d);
        setAgents(a);
        setHosts(h);
        if (!selectedId && d.length > 0) {
          const firstPending = d.find((x) => x.status === 'pending') ?? d[0];
          setSelectedId(firstPending.id);
        }
      })
      .catch(() => {
        if (cancelled) return;
        // Keep clean empty state with Load demo data button when backend isn't running
      });

    return () => {
      cancelled = true;
    };
  }, [demoRequested]);

  // WebSocket live updates
  useEffect(() => {
    if (demoRequested) return;

    const socket = new NodSocket({
      onStateChange: setWsState,
      onEvent: (event) => {
        if (event.type === 'decision.created') {
          setDecisions((prev) => {
            if (prev.some((d) => d.id === event.decision.id)) {
              return prev.map((d) => (d.id === event.decision.id ? event.decision : d));
            }
            return [event.decision, ...prev];
          });
        } else if (event.type === 'decision.answered') {
          setDecisions((prev) =>
            prev.map((d) => {
              if (d.id !== event.decisionId) return d;
              if (event.decision) return event.decision;
              return {
                ...d,
                status: 'answered',
                answeredAt: event.answeredAt || new Date().toISOString(),
                resumedMs: event.resumedMs ?? d.resumedMs ?? 400,
                answer: event.answer ?? d.answer,
              };
            })
          );
        } else if (event.type === 'decision.snoozed') {
          setDecisions((prev) =>
            prev.map((d) => {
              if (d.id !== event.decisionId) return d;
              if (event.decision) return event.decision;
              return {
                ...d,
                status: 'snoozed',
                snoozedUntil: event.snoozedUntil,
              };
            })
          );
        } else if (event.type === 'agent.heartbeat') {
          setAgents((prev) => {
            const idx = prev.findIndex((a) => a.id === event.agent.id);
            if (idx === -1) return [...prev, event.agent];
            const copy = [...prev];
            copy[idx] = { ...copy[idx], ...event.agent };
            return copy;
          });
        }
      },
    });

    socket.connect();
    return () => socket.disconnect();
  }, [demoRequested]);

  // Computed lists
  const pendingAll = useMemo(
    () =>
      decisions
        .filter((d) => d.status === 'pending')
        .sort((a, b) => {
          if (a.blocking !== b.blocking) return a.blocking ? -1 : 1;
          return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
        }),
    [decisions]
  );

  const snoozedAll = useMemo(
    () => decisions.filter((d) => d.status === 'snoozed'),
    [decisions]
  );

  const answeredAll = useMemo(
    () =>
      decisions
        .filter((d) => d.status === 'answered')
        .sort(
          (a, b) =>
            new Date(b.answeredAt || b.createdAt).getTime() -
            new Date(a.answeredAt || a.createdAt).getTime()
        ),
    [decisions]
  );

  const hostGroups = useMemo(() => buildHostGroups(decisions, agents, hosts), [decisions, agents, hosts]);

  const blockingCount = useMemo(() => pendingAll.filter((d) => d.blocking).length, [pendingAll]);
  const asyncCount = pendingAll.length - blockingCount;

  const matchesFilters = useCallback(
    (d: Decision) => {
      if (activeHostFilter && d.host !== activeHostFilter) return false;
      if (activeAgentFilter && d.agentName !== activeAgentFilter) return false;
      const q = searchQuery.trim().toLowerCase();
      if (q) {
        const hay = `${d.host} ${d.repo} ${d.branch} ${d.agentName} ${d.question}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    },
    [activeHostFilter, activeAgentFilter, searchQuery]
  );

  const filteredDesktopPending = useMemo(() => {
    const base = desktopNav === 'blocking' ? pendingAll.filter((d) => d.blocking) : pendingAll;
    return base.filter(matchesFilters);
  }, [desktopNav, pendingAll, matchesFilters]);

  const filteredDesktopAnswered = useMemo(
    () => answeredAll.filter(matchesFilters),
    [answeredAll, matchesFilters]
  );

  const filteredMobilePending = useMemo(() => {
    const base =
      mobileFilterMode === 'blocking' ? pendingAll.filter((d) => d.blocking) : pendingAll;
    return base.filter(matchesFilters);
  }, [mobileFilterMode, pendingAll, matchesFilters]);

  // Optimistic answer submission
  const handleSubmitAnswer = useCallback(
    async (decision: Decision, payload: AnswerPayload) => {
      const prevDecisions = decisions;
      const nowIso = new Date().toISOString();
      const summary = payload.text || payload.label || payload.optionKey || 'Answered';

      setDecisions((curr) =>
        curr.map((d) =>
          d.id === decision.id
            ? {
                ...d,
                status: 'answered',
                answeredAt: nowIso,
                resumedMs: 400,
                answer: {
                  optionId: payload.optionId,
                  optionKey: payload.optionKey,
                  label: payload.label,
                  text: payload.text,
                  pinned: payload.pin,
                  pinTtl: payload.pinTtl,
                },
              }
            : d
        )
      );

      if (mobileDetailId === decision.id) setMobileDetailId(null);
      showToast(`Nod sent · ${summary}`, 'ok');

      if (isDemo) return;

      try {
        const serverAnswer = await answerDecision(decision.id, payload);
        if (serverAnswer) {
          setDecisions((curr) =>
            curr.map((d) =>
              d.id === decision.id ? { ...d, answer: { ...d.answer, ...serverAnswer } } : d
            )
          );
        }
      } catch {
        setDecisions(prevDecisions);
        showToast('Failed to send nod — reverted', 'error');
      }
    },
    [decisions, isDemo, mobileDetailId, showToast]
  );

  const handleQuickPick = useCallback(
    (decision: Decision, optionId: string, optionKey: string, label: string) => {
      handleSubmitAnswer(decision, {
        optionId,
        optionKey,
        label,
        pin: false,
      });
    },
    [handleSubmitAnswer]
  );

  const handleSnooze = useCallback(
    async (id: string) => {
      const prevDecisions = decisions;
      const fallbackUntil = new Date(Date.now() + 15 * 60_000).toISOString();

      setDecisions((curr) =>
        curr.map((d) => (d.id === id ? { ...d, status: 'snoozed', snoozedUntil: fallbackUntil } : d))
      );
      if (mobileDetailId === id) setMobileDetailId(null);
      showToast('Snoozed for 15m', 'default');

      if (isDemo) return;

      try {
        const { snoozedUntil } = await snoozeDecision(id, 15);
        setDecisions((curr) =>
          curr.map((d) => (d.id === id ? { ...d, snoozedUntil } : d))
        );
      } catch {
        setDecisions(prevDecisions);
        showToast('Failed to snooze — reverted', 'error');
      }
    },
    [decisions, isDemo, mobileDetailId, showToast]
  );

  const handleToggleHostFilter = useCallback((host: string) => {
    setActiveAgentFilter(null);
    setActiveHostFilter((curr) => (curr === host ? null : host));
  }, []);

  const handleToggleAgentFilter = useCallback((host: string, agentName: string) => {
    setActiveHostFilter((currHost) => {
      if (currHost === host && activeAgentFilter === agentName) {
        setActiveAgentFilter(null);
        return null;
      }
      setActiveAgentFilter(agentName);
      return host;
    });
  }, [activeAgentFilter]);

  const handleClearFilters = useCallback(() => {
    setActiveHostFilter(null);
    setActiveAgentFilter(null);
  }, []);

  if (isDesktop) {
    return (
      <>
        <DesktopCockpit
          nav={desktopNav}
          onNavChange={setDesktopNav}
          decisions={filteredDesktopPending}
          answered={filteredDesktopAnswered}
          hostGroups={hostGroups}
          selectedId={selectedId}
          onSelectId={setSelectedId}
          searchQuery={searchQuery}
          onSearchQueryChange={setSearchQuery}
          activeHostFilter={activeHostFilter}
          activeAgentFilter={activeAgentFilter}
          onToggleHostFilter={handleToggleHostFilter}
          onToggleAgentFilter={handleToggleAgentFilter}
          onClearFilters={handleClearFilters}
          onSubmitAnswer={handleSubmitAnswer}
          onQuickPick={handleQuickPick}
          onSnooze={handleSnooze}
          nowMs={nowMs}
          wsState={wsState}
          allPendingCount={pendingAll.length}
          blockingCount={blockingCount}
          asyncCount={asyncCount}
          isDemo={isDemo}
          onLoadDemo={loadDemo}
          pushAvailable={pushAvailable}
          onEnablePush={handleEnablePush}
        />
        <Toast toast={toast} onDismiss={() => setToast(null)} />
      </>
    );
  }

  const mobileDetailDecision = mobileDetailId
    ? decisions.find((d) => d.id === mobileDetailId) ?? null
    : null;

  return (
    <div className="mobile-shell">
      {mobileDetailDecision ? (
        <MobileDetail
          decision={mobileDetailDecision}
          nowMs={nowMs}
          onBack={() => setMobileDetailId(null)}
          onSnooze={handleSnooze}
          onSubmitAnswer={handleSubmitAnswer}
        />
      ) : (
        <>
          {mobileTab === 'inbox' && (
            <MobileInbox
              decisions={filteredMobilePending}
              snoozed={snoozedAll}
              hostGroups={hostGroups}
              filterMode={mobileFilterMode}
              onFilterMode={setMobileFilterMode}
              onOpenLog={() => setMobileTab('log')}
              onSelectDecision={(id) => setMobileDetailId(id)}
              onQuickPick={handleQuickPick}
              nowMs={nowMs}
              wsState={wsState}
              activeHostFilter={activeHostFilter}
              activeAgentFilter={activeAgentFilter}
              onClearFilters={handleClearFilters}
              blockingCount={blockingCount}
              allPendingCount={pendingAll.length}
              isDemo={isDemo}
              onLoadDemo={loadDemo}
              pushAvailable={pushAvailable}
              onEnablePush={handleEnablePush}
            />
          )}

          {mobileTab === 'agents' && (
            <MobileAgents
              hostGroups={hostGroups}
              onFilterByHost={(host) => {
                setActiveHostFilter(host);
                setActiveAgentFilter(null);
                setMobileTab('inbox');
              }}
              onFilterByAgent={(host, agentName) => {
                setActiveHostFilter(host);
                setActiveAgentFilter(agentName);
                setMobileTab('inbox');
              }}
            />
          )}

          {mobileTab === 'log' && <MobileLog answered={answeredAll} />}

          <nav className="m-tabs" aria-label="Main">
            <button
              type="button"
              className={mobileTab === 'inbox' ? 'is-on' : ''}
              onClick={() => setMobileTab('inbox')}
            >
              <InboxIcon size={22} />
              Inbox
              {pendingAll.length > 0 && <b className="num">{pendingAll.length}</b>}
            </button>
            <button
              type="button"
              className={mobileTab === 'agents' ? 'is-on' : ''}
              onClick={() => setMobileTab('agents')}
            >
              <AgentsIcon size={22} />
              Agents
            </button>
            <button
              type="button"
              className={mobileTab === 'log' ? 'is-on' : ''}
              onClick={() => setMobileTab('log')}
            >
              <LogIcon size={22} />
              Log
            </button>
          </nav>
        </>
      )}
      <Toast toast={toast} onDismiss={() => setToast(null)} />
    </div>
  );
}
export default App;
