import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import type { AnswerPayload, Decision, HostGroup, PinTtl, WsState } from '../types';
import {
  formatClockElapsed,
  formatClockTime,
  formatMedianDuration,
  formatResumed,
  formatShortTimestamp,
} from '../lib/time';
import { DiffViewer } from './DiffViewer';
import {
  BellIcon,
  ChatIcon,
  CheckIcon,
  ChevronRight,
  CmdIcon,
  InboxIcon,
  LogIcon,
  PauseCircleIcon,
  PinIcon,
  ReturnIcon,
  SearchIcon,
} from './Icons';

export type DesktopNav = 'inbox' | 'blocking' | 'log';

interface DesktopCockpitProps {
  nav: DesktopNav;
  onNavChange: (nav: DesktopNav) => void;
  decisions: Decision[];
  answered: Decision[];
  hostGroups: HostGroup[];
  selectedId: string | null;
  onSelectId: (id: string) => void;
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  activeHostFilter: string | null;
  activeAgentFilter: string | null;
  onToggleHostFilter: (host: string) => void;
  onToggleAgentFilter: (host: string, agentName: string) => void;
  onClearFilters: () => void;
  onSubmitAnswer: (decision: Decision, payload: AnswerPayload) => void;
  onQuickPick: (decision: Decision, optionId: string, optionKey: string, label: string) => void;
  onSnooze: (id: string) => void;
  nowMs: number;
  wsState: WsState;
  allPendingCount: number;
  blockingCount: number;
  asyncCount: number;
  pushAvailable: boolean;
  onEnablePush: () => void;
}

function DesktopQueueCard({
  decision: d,
  isSelected,
  nowMs,
  onSelectId,
  onSubmitAnswer,
}: {
  decision: Decision;
  isSelected: boolean;
  nowMs: number;
  onSelectId: (id: string) => void;
  onSubmitAnswer: (decision: Decision, payload: AnswerPayload) => void;
}) {
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [freeform, setFreeform] = useState('');

  const toggleKey = (key: string) => {
    setSelectedKeys((curr) =>
      curr.includes(key) ? curr.filter((k) => k !== key) : [...curr, key]
    );
  };

  const canSend = selectedKeys.length > 0 || freeform.trim().length > 0;

  const handleSend = () => {
    if (!canSend) return;
    const trimmed = freeform.trim();
    const chosenOpts = d.options.filter((o) => selectedKeys.includes(o.key));
    const choiceKeys = chosenOpts.map((o) => o.key);
    onSubmitAnswer(d, {
      choiceKeys: choiceKeys.length > 0 ? choiceKeys : undefined,
      optionKey: choiceKeys.length > 0 ? choiceKeys.join(', ') : undefined,
      optionId: chosenOpts.length === 1 ? chosenOpts[0].id : undefined,
      label: chosenOpts.length > 0 ? chosenOpts.map((o) => o.label).join(' + ') : undefined,
      text: trimmed || undefined,
      pin: false,
    });
    setSelectedKeys([]);
    setFreeform('');
  };

  return (
    <article
      className={`row ${d.blocking ? 'b' : ''} ${isSelected ? 'is-on' : ''}`}
      onClick={() => onSelectId(d.id)}
    >
      <div className="t">
        <span className="mono clip">
          {d.host} · {d.repo} · {d.branch}
        </span>
        <time>{formatClockElapsed(d.createdAt, nowMs)}</time>
      </div>
      <div className="line">
        {d.lineage.map((node, i) => (
          <Fragment key={`${node.name}-${i}`}>
            {i > 0 && <ChevronRight size={10} />}
            <span>{node.host && i === 0 ? `${node.host} ${node.name}` : node.name}</span>
          </Fragment>
        ))}
      </div>
      <h3>{d.question}</h3>
      {d.options.length > 0 && (
        <div className="qp" role="group" aria-label="Options">
          {d.options.map((opt) => {
            const isOn = selectedKeys.includes(opt.key);
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={isOn}
                className={isOn ? 'is-on' : ''}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectId(d.id);
                  toggleKey(opt.key);
                }}
              >
                <span className="k">{opt.key}</span>
                <span className="qp-body">
                  <span className="qp-label">
                    {opt.label}
                    {opt.recommended ? <small> (Rec)</small> : null}
                  </span>
                  {opt.description && <span className="qp-desc">{opt.description}</span>}
                </span>
                <span className="qp-check" aria-hidden="true">
                  {isOn && <CheckIcon size={10} style={{ strokeWidth: 3 }} />}
                </span>
              </button>
            );
          })}
        </div>
      )}
      <div className="qp-compose" onClick={(e) => e.stopPropagation()}>
        <input
          type="text"
          aria-label="Add a note or reply"
          placeholder="Add a note or reply…"
          value={freeform}
          onChange={(e) => setFreeform(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && canSend) {
              e.preventDefault();
              handleSend();
            }
          }}
        />
        <button
          type="button"
          className="qp-send"
          disabled={!canSend}
          onClick={handleSend}
        >
          Send Nod
        </button>
      </div>
    </article>
  );
}

export function DesktopCockpit({
  nav,
  onNavChange,
  decisions,
  answered,
  hostGroups,
  selectedId,
  onSelectId,
  searchQuery,
  onSearchQueryChange,
  activeHostFilter,
  activeAgentFilter,
  onToggleHostFilter,
  onToggleAgentFilter,
  onClearFilters,
  onSubmitAnswer,
  onSnooze,
  nowMs,
  wsState,
  allPendingCount,
  blockingCount,
  asyncCount,
  pushAvailable,
  onEnablePush,
}: DesktopCockpitProps) {
  const searchRef = useRef<HTMLInputElement>(null);
  const freeformRef = useRef<HTMLInputElement>(null);

  const visibleList = nav === 'log' ? answered : decisions;
  const activeDecision = useMemo(
    () => visibleList.find((d) => d.id === selectedId) ?? visibleList[0] ?? null,
    [visibleList, selectedId]
  );

  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [freeform, setFreeform] = useState('');
  const [pin, setPin] = useState(true);
  const [pinTtl, setPinTtl] = useState<PinTtl>('forever');

  useEffect(() => {
    setSelectedKeys([]);
    setFreeform('');
  }, [activeDecision?.id]);

  const toggleKey = (key: string) => {
    setSelectedKeys((curr) =>
      curr.includes(key) ? curr.filter((k) => k !== key) : [...curr, key]
    );
  };

  const canSend = selectedKeys.length > 0 || freeform.trim().length > 0;

  const totalAgents = useMemo(
    () => hostGroups.reduce((sum, hg) => sum + hg.agentCount, 0),
    [hostGroups]
  );

  const medianNod = useMemo(() => formatMedianDuration(answered), [answered]);

  const recentFour = useMemo(() => answered.slice(0, 4), [answered]);

  const handleSend = () => {
    if (!activeDecision || activeDecision.status !== 'pending' || !canSend) return;
    const trimmed = freeform.trim();
    const chosenOpts = activeDecision.options.filter((o) => selectedKeys.includes(o.key));
    const choiceKeys = chosenOpts.map((o) => o.key);
    onSubmitAnswer(activeDecision, {
      choiceKeys: choiceKeys.length > 0 ? choiceKeys : undefined,
      optionKey: choiceKeys.length > 0 ? choiceKeys.join(', ') : undefined,
      optionId: chosenOpts.length === 1 ? chosenOpts[0].id : undefined,
      label: chosenOpts.length > 0 ? chosenOpts.map((o) => o.label).join(' + ') : undefined,
      text: trimmed || undefined,
      pin,
      pinTtl: pin ? pinTtl : undefined,
    });
    setSelectedKeys([]);
    setFreeform('');
  };

  const openFirstLink = (d: Decision) => {
    const link = d.context?.links?.[0];
    if (!link?.url) return;
    window.open(link.url, '_blank', 'noopener,noreferrer');
  };

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable;

      if (e.key === 'Escape' && isTyping) {
        target?.blur();
        return;
      }

      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        handleSend();
        return;
      }

      if (isTyping) return;

      if (e.key === '/') {
        e.preventDefault();
        searchRef.current?.focus();
        return;
      }

      if (visibleList.length === 0) return;
      const currentIdx = Math.max(
        0,
        visibleList.findIndex((d) => d.id === activeDecision?.id)
      );

      if (e.key === 'j' || e.key === 'J' || e.key === 'ArrowDown') {
        e.preventDefault();
        const next = visibleList[Math.min(visibleList.length - 1, currentIdx + 1)];
        if (next) onSelectId(next.id);
        return;
      }

      if (e.key === 'k' || e.key === 'K' || e.key === 'ArrowUp') {
        e.preventDefault();
        const prev = visibleList[Math.max(0, currentIdx - 1)];
        if (prev) onSelectId(prev.id);
        return;
      }

      if (!activeDecision || activeDecision.status !== 'pending') return;

      if (/^[1-9]$/.test(e.key)) {
        const idx = Number(e.key) - 1;
        const opt = activeDecision.options[idx];
        if (opt) {
          e.preventDefault();
          toggleKey(opt.key);
        }
        return;
      }

      if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        onSnooze(activeDecision.id);
        return;
      }

      if ((e.key === 'o' || e.key === 'O') && activeDecision.context?.links?.[0]?.url) {
        e.preventDefault();
        openFirstLink(activeDecision);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  return (
    <div className="cockpit">
      {/* Top Telemetry Strip */}
      <header className="tele">
        <div className="mark" aria-label="nod">
          n<i>o</i>d
        </div>
        <div>
          {hostGroups.length > 0 ? (
            hostGroups.map((hg) => (
              <button
                key={hg.host}
                type="button"
                className={`hp mono ${activeHostFilter === hg.host ? 'is-on' : ''}`}
                onClick={() => onToggleHostFilter(hg.host)}
                title={`Filter by ${hg.host}`}
              >
                <i
                  className={`led ${hg.waitingCount > 0 ? 'wait' : hg.status === 'online' ? 'on' : ''}`}
                />
                {hg.host}
                <span className={hg.waitingCount === 0 ? 'zero' : ''}>{hg.waitingCount}</span>
              </button>
            ))
          ) : (
            <span className="mono" style={{ color: 'var(--text-3)' }}>
              No hosts online
            </span>
          )}
        </div>
        <div>
          <b className="num">{totalAgents}</b>agents
        </div>
        <div className="num">
          <b className="hot">Blocking ({blockingCount})</b>
          <i className="dot">·</i>
          <span>Async ({asyncCount})</span>
        </div>
        <div>
          Median nod{' '}
          <b className="mono" style={{ fontSize: 12.5 }}>
            {medianNod}
          </b>
        </div>
        <div className="tele-right">
          {pushAvailable && (
            <button type="button" className="push-pill" onClick={onEnablePush}>
              <BellIcon size={12} />
              Enable Push
            </button>
          )}
          <span
            className="mono"
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              color: wsState === 'connected' ? 'var(--green)' : wsState === 'connecting' ? 'var(--amber)' : 'var(--red)',
            }}
            title={`WebSocket: ${wsState}`}
          >
            <i
              className={`led ${wsState === 'connected' ? 'on' : wsState === 'connecting' ? 'wait' : 'off'}`}
            />
            {wsState === 'connected' ? 'Live' : wsState === 'connecting' ? 'Syncing' : 'Offline'}
          </span>
          <span className="lg">
            <kbd>J</kbd>
            <kbd>K</kbd>
            <i>Move</i>
          </span>
          <span className="lg">
            <kbd>1</kbd>
            <kbd>2</kbd>
            <kbd>3</kbd>
            <i>Pick</i>
          </span>
          <span className="lg">
            <kbd>
              <CmdIcon size={11} />
            </kbd>
            <kbd>
              <ReturnIcon size={11} />
            </kbd>
            <i>Send</i>
          </span>
        </div>
      </header>

      {/* Left Rail */}
      <aside className="rail">
        <nav className="nav" aria-label="Main">
          <button
            type="button"
            className={nav === 'inbox' ? 'is-on' : ''}
            onClick={() => onNavChange('inbox')}
          >
            <InboxIcon size={16} />
            Inbox
            <b className="num">{allPendingCount}</b>
          </button>
          <button
            type="button"
            className={nav === 'blocking' ? 'is-on' : ''}
            onClick={() => onNavChange('blocking')}
          >
            <PauseCircleIcon size={16} />
            Blocking
            <b className={`num ${blockingCount > 0 ? 'hot' : ''}`}>{blockingCount}</b>
          </button>
          <button
            type="button"
            className={nav === 'log' ? 'is-on' : ''}
            onClick={() => onNavChange('log')}
          >
            <LogIcon size={16} />
            Log
            <b className="num">{answered.length}</b>
          </button>
        </nav>

        <div className="hd">
          Fleet
          {activeHostFilter || activeAgentFilter ? (
            <button type="button" className="r" onClick={onClearFilters}>
              Clear
            </button>
          ) : (
            <span className="r">Agents</span>
          )}
        </div>

        <div className="tree scroll">
          {hostGroups.map((hg) => (
            <section key={hg.host}>
              <button
                type="button"
                className={`host mono ${activeHostFilter === hg.host && !activeAgentFilter ? 'is-on' : ''}`}
                onClick={() => onToggleHostFilter(hg.host)}
              >
                {hg.host}
                <span>{hg.agentCount}</span>
              </button>
              {hg.agents.map((ag) => {
                const depth = Math.min(2, ag.depth ?? 0);
                const padLeft = 29 + depth * 16;
                const guideLeft = 15 + depth * 16;
                const waiting = (ag.waitingBlocking ?? 0) + (ag.waitingAsync ?? 0);
                const isSelected =
                  activeHostFilter === hg.host && activeAgentFilter === ag.name;
                return (
                  <button
                    key={ag.id}
                    type="button"
                    className={`nd ${waiting > 0 ? 'w' : ''} ${!ag.repo ? 's' : ''} ${isSelected ? 'is-on' : ''}`}
                    style={{ paddingLeft: padLeft }}
                    onClick={() => onToggleAgentFilter(hg.host, ag.name)}
                  >
                    <i className="g" style={{ left: guideLeft, height: 12 }} />
                    <i className="e" style={{ left: guideLeft }} />
                    <div>
                      <i
                        className={`led ${ag.status === 'waiting' ? 'wait' : ag.status === 'running' ? 'on' : ''}`}
                      />
                      <span className="clip">{ag.name}</span>
                      {waiting > 0 ? (
                        <span className={`ct ${(ag.waitingBlocking ?? 0) === 0 ? 'soft' : ''}`}>
                          {waiting}
                        </span>
                      ) : (
                        <small>{ag.status === 'running' ? 'running' : 'idle'}</small>
                      )}
                    </div>
                    {(ag.repo || ag.branch) && (
                      <span className="chip">
                        {ag.repo}
                        {ag.branch && <em>{ag.branch}</em>}
                      </span>
                    )}
                  </button>
                );
              })}
            </section>
          ))}
        </div>
      </aside>

      {/* Middle Queue */}
      <section className="mid" aria-label={nav === 'log' ? 'Decision log' : 'Decision queue'}>
        <div className="hd">
          {nav === 'log' ? 'Decision log' : 'Decision queue'}
          <span className="r">{nav === 'log' ? `${answered.length} answered` : 'Blocking first'}</span>
        </div>

        <label className="find">
          <SearchIcon size={14} />
          <input
            ref={searchRef}
            aria-label="Filter queue"
            placeholder="Filter by host, repo or branch"
            value={searchQuery}
            onChange={(e) => onSearchQueryChange(e.target.value)}
          />
          <kbd>/</kbd>
        </label>

        <div className="queue-list scroll">
          {visibleList.length === 0 ? (
            <div className="empty-state">
              <span className="empty-led" />
              <h2>{nav === 'log' ? 'No logs yet' : 'All clear'}</h2>
              <p>
                {searchQuery || activeHostFilter || activeAgentFilter
                  ? 'No decisions match your active filters.'
                  : nav === 'log'
                    ? 'Answered decisions will appear here.'
                    : 'No agents waiting for a nod right now.'}
              </p>
              {(searchQuery || activeHostFilter || activeAgentFilter) && (
                <button
                  type="button"
                  className="btn-ghost"
                  onClick={() => {
                    onSearchQueryChange('');
                    onClearFilters();
                  }}
                >
                  Clear filters
                </button>
              )}
            </div>
          ) : nav === 'log' ? (
            visibleList.map((d) => {
              const isSelected = d.id === activeDecision?.id;
              const isFreeform = !d.answer?.optionKey && Boolean(d.answer?.text);
              return (
                <article
                  key={d.id}
                  className={`row ${isSelected ? 'is-on' : ''}`}
                  onClick={() => onSelectId(d.id)}
                >
                  <div className="t">
                    <span className="mono clip">
                      {d.host} · {d.repo} · {d.branch}
                    </span>
                    <time>{formatShortTimestamp(d.answeredAt || d.createdAt)}</time>
                  </div>
                  <h3 className="clip">{d.question}</h3>
                  <div className="ans" style={{ fontSize: 12.5 }}>
                    <span className="badge" style={{ width: 18, height: 18, fontSize: 11 }}>
                      {isFreeform ? <ChatIcon size={11} /> : d.answer?.optionKey || '✓'}
                    </span>
                    <span className="clip">
                      {isFreeform
                        ? `“${d.answer?.text}”`
                        : [d.answer?.label || d.answer?.optionKey || 'Answered', d.answer?.text ? `“${d.answer.text}”` : '']
                            .filter(Boolean)
                            .join(' · ')}
                    </span>
                    <span className="res num" style={{ marginLeft: 'auto', fontSize: 11.5 }}>
                      {formatResumed(d.resumedMs)}
                    </span>
                  </div>
                </article>
              );
            })
          ) : (
            visibleList.map((d) => (
              <DesktopQueueCard
                key={d.id}
                decision={d}
                isSelected={d.id === activeDecision?.id}
                nowMs={nowMs}
                onSelectId={onSelectId}
                onSubmitAnswer={onSubmitAnswer}
              />
            ))
          )}
        </div>
      </section>

      {/* Right Decision Workbench */}
      <main className="det">
        {!activeDecision ? (
          <div className="empty-state">
            <span className="empty-led" />
            <h2>All clear — no agents waiting</h2>
            <p>
              Connected to live nod stream ({wsState}). Decisions will appear here in real time.
            </p>
          </div>
        ) : (
          <>
            <div className="hd">
              <span className={`state ${activeDecision.blocking ? 'block' : ''}`}>
                {activeDecision.status === 'answered'
                  ? 'Answered'
                  : activeDecision.blocking
                    ? 'Blocking'
                    : 'Async'}
              </span>
              <span className="num">
                {activeDecision.status === 'answered'
                  ? `${activeDecision.agentName} · ${formatClockTime(activeDecision.answeredAt || activeDecision.createdAt)}`
                  : `${activeDecision.agentName} has waited ${formatClockElapsed(activeDecision.createdAt, nowMs)}`}
              </span>
              {activeDecision.status === 'pending' && (
                <button
                  type="button"
                  className="gh"
                  style={{ marginLeft: 'auto' }}
                  onClick={() => onSnooze(activeDecision.id)}
                >
                  Snooze <kbd>S</kbd>
                </button>
              )}
              {activeDecision.context?.links?.[0]?.url && (
                <button
                  type="button"
                  className="gh"
                  style={activeDecision.status !== 'pending' ? { marginLeft: 'auto' } : undefined}
                  onClick={() => openFirstLink(activeDecision)}
                >
                  {activeDecision.context.links[0].label || 'Open link'} <kbd>O</kbd>
                </button>
              )}
            </div>

            <div className="det-scroll scroll">
              <div className="ask">
                <h2>{activeDecision.question}</h2>
              </div>

              <section className="trace" aria-label="Lineage trace">
                {activeDecision.lineage.map((node, idx, arr) => (
                  <div key={`${node.name}-${idx}`}>
                    <p>
                      <i
                        className={`led ${
                          activeDecision.status === 'answered'
                            ? 'on'
                            : node.status === 'waiting'
                              ? 'wait'
                              : node.status === 'idle'
                                ? ''
                                : 'on'
                        }`}
                      />
                      <span className="clip">{node.name}</span>
                      <small className={node.status === 'waiting' && activeDecision.status === 'pending' ? 'w' : ''}>
                        {activeDecision.status === 'answered'
                          ? 'resumed'
                          : node.status === 'waiting'
                            ? 'needs a nod'
                            : node.status === 'idle'
                              ? 'idle'
                              : 'running'}
                      </small>
                    </p>
                    <span className="mono clip">
                      {[node.host, node.branch].filter(Boolean).join(' / ') || activeDecision.host}
                    </span>
                    {idx < arr.length - 1 && (
                      <span className="ar">
                        <ChevronRight size={10} />
                      </span>
                    )}
                  </div>
                ))}
              </section>

              {activeDecision.context?.meta && activeDecision.context.meta.length > 0 && (
                <dl className="meta num">
                  {activeDecision.context.meta.slice(0, 4).map((item, idx) => (
                    <div key={`${item.label}-${idx}`}>
                      <dt>{item.label}</dt>
                      <dd className={item.tone === 'ok' ? 'ok' : item.tone === 'bad' ? 'bad' : ''}>
                        {item.value}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}

              <div className="wb">
                <DiffViewer
                  diff={activeDecision.context?.diff}
                  payload={activeDecision.context?.payload}
                  mode="desktop"
                />

                {activeDecision.status === 'answered' ? (
                  <div className="card">
                    <div className="ans">
                      <span className="badge">
                        {!activeDecision.answer?.optionKey && activeDecision.answer?.text ? (
                          <ChatIcon size={13} />
                        ) : (
                          activeDecision.answer?.optionKey || '✓'
                        )}
                      </span>
                      <span>
                        {[activeDecision.answer?.label || activeDecision.answer?.optionKey, activeDecision.answer?.text ? `“${activeDecision.answer.text}”` : '']
                          .filter(Boolean)
                          .join(' · ') || 'Answered'}
                      </span>
                      <span className="res num" style={{ marginLeft: 'auto' }}>
                        {formatResumed(activeDecision.resumedMs)}
                      </span>
                    </div>
                    {activeDecision.answer?.pinned && (
                      <div style={{ marginTop: 8, display: 'flex', alignItems: 'center', gap: 6, color: 'var(--text-2)', fontSize: 12 }}>
                        <PinIcon size={13} />
                        <span>
                          Pinned
                          {activeDecision.answer.pinTtl
                            ? ` (${activeDecision.answer.pinTtl === 'forever' ? '∞' : activeDecision.answer.pinTtl})`
                            : ''}
                        </span>
                      </div>
                    )}
                  </div>
                ) : (
                  <>
                    {activeDecision.options.length > 0 && (
                      <div className="ol" role="group" aria-label="Options">
                        {activeDecision.options.map((opt, idx) => {
                          const isOn = selectedKeys.includes(opt.key);
                          return (
                            <button
                              key={opt.id}
                              type="button"
                              aria-pressed={isOn}
                              className={isOn ? 'is-on' : ''}
                              onClick={() => toggleKey(opt.key)}
                            >
                              <kbd>{idx + 1}</kbd>
                              <span className="k">{opt.key}</span>
                              <span className="ol-body">
                                <strong>
                                  {opt.label}
                                  {opt.recommended && <span className="rec">Recommended</span>}
                                </strong>
                                {opt.description && <p>{opt.description}</p>}
                              </span>
                              <span className="radio">
                                {isOn && <CheckIcon size={10} style={{ strokeWidth: 3 }} />}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    <div className="cp">
                      <div className="a">
                        <input
                          ref={freeformRef}
                          aria-label="Add a note or reply"
                          placeholder="Add a note or reply…"
                          value={freeform}
                          onChange={(e) => setFreeform(e.target.value)}
                        />
                      </div>
                      <div className="f">
                        <button
                          type="button"
                          className="pin"
                          role="switch"
                          aria-checked={pin}
                          onClick={() => setPin((v) => !v)}
                        >
                          <span className={`switch ${pin ? 'is-on' : ''}`}>
                            <i />
                          </span>
                          Pin decision
                        </button>
                        <span className="mono">ttl</span>
                        <span className="ttl" role="radiogroup" aria-label="Pin lifetime">
                          {(['2d', '7d', 'forever'] as PinTtl[]).map((ttl) => (
                            <button
                              key={ttl}
                              type="button"
                              className={pinTtl === ttl ? 'is-on' : ''}
                              onClick={() => setPinTtl(ttl)}
                              disabled={!pin}
                            >
                              {ttl === 'forever' ? '∞' : ttl}
                            </button>
                          ))}
                        </span>
                        <button
                          type="button"
                          className="send"
                          onClick={handleSend}
                          disabled={!canSend}
                        >
                          Send Nod
                          <span className="sc">
                            <CmdIcon size={13} />
                            <ReturnIcon size={13} />
                          </span>
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>

            <section className="logs">
              <div className="hd">
                Recent decisions
                <button type="button" className="r" onClick={() => onNavChange('log')}>
                  Open log
                </button>
              </div>
              {recentFour.length === 0 ? (
                <div className="lr" style={{ gridTemplateColumns: '1fr' }}>
                  <span style={{ color: 'var(--text-3)' }}>No answered decisions yet</span>
                </div>
              ) : (
                recentFour.map((d) => {
                  const isFreeform = !d.answer?.optionKey && Boolean(d.answer?.text);
                  return (
                    <div
                      className="lr"
                      key={d.id}
                      style={{ cursor: 'pointer' }}
                      onClick={() => {
                        onNavChange('log');
                        onSelectId(d.id);
                      }}
                    >
                      <time className="num">{formatShortTimestamp(d.answeredAt || d.createdAt)}</time>
                      <span className="clip">{d.agentName}</span>
                      <b>{isFreeform ? <ChatIcon size={11} /> : d.answer?.optionKey || '✓'}</b>
                      <span className="clip">
                        {d.question}
                        <span className="o">
                          {isFreeform
                            ? `“${d.answer?.text}”`
                            : d.answer?.label || d.answer?.text || ''}
                        </span>
                      </span>
                      <span className="ok num">{formatResumed(d.resumedMs)}</span>
                      {d.answer?.pinned ? <PinIcon size={13} aria-label="pinned" /> : <span />}
                    </div>
                  );
                })
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
