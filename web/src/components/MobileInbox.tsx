import { Fragment, useState } from 'react';
import type { AnswerPayload, Decision, HostGroup, WsState } from '../types';
import { formatClockTime, formatCompactElapsed } from '../lib/time';
import { BellIcon, CheckIcon, ChevronRight, ClockIcon } from './Icons';

interface MobileInboxProps {
  decisions: Decision[];
  snoozed: Decision[];
  hostGroups: HostGroup[];
  filterMode: 'blocking' | 'all';
  onFilterMode: (mode: 'blocking' | 'all') => void;
  onOpenLog: () => void;
  onSelectDecision: (id: string) => void;
  onSubmitAnswer: (decision: Decision, payload: AnswerPayload) => void;
  nowMs: number;
  wsState: WsState;
  activeHostFilter: string | null;
  activeAgentFilter: string | null;
  onClearFilters: () => void;
  blockingCount: number;
  allPendingCount: number;
  pushAvailable: boolean;
  onEnablePush: () => void;
}

function MobileInboxCard({
  decision: d,
  nowMs,
  onSelectDecision,
  onSubmitAnswer,
}: {
  decision: Decision;
  nowMs: number;
  onSelectDecision: (id: string) => void;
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
    <article className="card">
      <button
        type="button"
        className="card-tap"
        onClick={() => onSelectDecision(d.id)}
      >
        <div className="src">
          <div className="line">
            {d.lineage.map((node, i) => (
              <Fragment key={`${node.name}-${i}`}>
                {i > 0 && <ChevronRight size={10} />}
                <span>{node.host && i === 0 ? `${node.host} ${node.name}` : node.name}</span>
              </Fragment>
            ))}
          </div>
          <time className="num">
            <span className={`state ${d.blocking ? 'block' : ''}`}>
              {d.blocking ? 'Blocking' : 'Async'}
            </span>
            {' · '}
            {formatCompactElapsed(d.createdAt, nowMs)}
          </time>
        </div>
        <div className="mono src2 clip">
          {d.host} · {d.repo} · {d.branch}
        </div>
        <h2 className="q">{d.question}</h2>
      </button>

      {d.options.length > 0 && (
        <div className="picks" role="group" aria-label="Options">
          {d.options.map((opt) => {
            const isOn = selectedKeys.includes(opt.key);
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={isOn}
                className={`pick ${isOn ? 'is-on' : ''}`}
                onClick={() => toggleKey(opt.key)}
              >
                <span className="k">{opt.key}</span>
                <span className="pick-body">
                  <span className="pick-label">
                    {opt.label}
                    {opt.recommended ? <small> (Rec)</small> : null}
                  </span>
                  {opt.description && <span className="pick-desc">{opt.description}</span>}
                </span>
                <span className="pick-check" aria-hidden="true">
                  {isOn && <CheckIcon size={11} style={{ strokeWidth: 3 }} />}
                </span>
              </button>
            );
          })}
        </div>
      )}

      <div className="card-compose">
        <input
          type="text"
          aria-label="Add a note or reply"
          placeholder="Add a note or reply…"
          value={freeform}
          onChange={(e) => setFreeform(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey || e.key === 'Enter') && e.key === 'Enter' && canSend) {
              e.preventDefault();
              handleSend();
            }
          }}
        />
        <button
          type="button"
          className="card-send"
          disabled={!canSend}
          onClick={handleSend}
        >
          Send Nod
        </button>
      </div>
    </article>
  );
}

export function MobileInbox({
  decisions,
  snoozed,
  hostGroups,
  filterMode,
  onFilterMode,
  onOpenLog,
  onSelectDecision,
  onSubmitAnswer,
  nowMs,
  wsState,
  activeHostFilter,
  activeAgentFilter,
  onClearFilters,
  blockingCount,
  allPendingCount,
  pushAvailable,
  onEnablePush,
}: MobileInboxProps) {
  const hostCount = Math.max(hostGroups.length, 0);
  const displayLeds = hostGroups.slice(0, 5);

  return (
    <>
      <header className="m-top">
        <h1 className="mark" aria-label="nod">
          n<i>o</i>d
        </h1>
        <div className="pulse">
          {pushAvailable && (
            <button type="button" className="push-pill" onClick={onEnablePush} aria-label="Enable push notifications">
              <BellIcon size={12} />
            </button>
          )}
          <span className="leds" aria-hidden="true">
            {displayLeds.length > 0 ? (
              displayLeds.map((hg) => (
                <i
                  key={hg.host}
                  className={`led ${hg.waitingCount > 0 ? 'wait' : hg.status === 'online' ? 'on' : ''}`}
                  title={`${hg.host}: ${hg.waitingCount} waiting`}
                />
              ))
            ) : (
              <i className={`led ${wsState === 'connected' ? 'on' : wsState === 'connecting' ? 'wait' : 'off'}`} />
            )}
          </span>
          <span className="num">
            {hostCount > 0 ? `${hostCount} host${hostCount === 1 ? '' : 's'}` : wsState}
            <i className="dot">·</i>
            {allPendingCount} waiting
          </span>
          <span
            className={`led ${wsState === 'connected' ? 'on' : wsState === 'connecting' ? 'wait' : 'off'}`}
            title={`WebSocket: ${wsState}`}
            aria-label={`WebSocket ${wsState}`}
          />
        </div>
      </header>

      <div className="seg m-filter" role="tablist" aria-label="Inbox filter">
        <button
          type="button"
          role="tab"
          aria-selected={filterMode === 'blocking'}
          className={filterMode === 'blocking' ? 'is-on' : ''}
          onClick={() => onFilterMode('blocking')}
        >
          Blocking<span>{blockingCount}</span>
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={filterMode === 'all'}
          className={filterMode === 'all' ? 'is-on' : ''}
          onClick={() => onFilterMode('all')}
        >
          All<span>{allPendingCount}</span>
        </button>
        <button type="button" role="tab" aria-selected={false} onClick={onOpenLog}>
          Log
        </button>
      </div>

      {(activeHostFilter || activeAgentFilter) && (
        <div className="m-filter-chip">
          <span className="mono">
            Filter: {activeHostFilter || ''}
            {activeHostFilter && activeAgentFilter ? ' · ' : ''}
            {activeAgentFilter || ''}
          </span>
          <button type="button" onClick={onClearFilters}>
            Clear
          </button>
        </div>
      )}

      <section className="m-list scroll" aria-label="Decisions">
        {decisions.length === 0 && snoozed.length === 0 ? (
          <div className="empty-state">
            <span className="empty-led" />
            <h2>All clear</h2>
            <p>
              {activeHostFilter || activeAgentFilter
                ? 'No waiting decisions match the current filter.'
                : 'No agents waiting for a nod right now.'}
            </p>
            {(activeHostFilter || activeAgentFilter) && (
              <button type="button" className="btn-ghost" onClick={onClearFilters}>
                Clear filter
              </button>
            )}
          </div>
        ) : (
          <>
            {decisions.map((d) => (
              <MobileInboxCard
                key={d.id}
                decision={d}
                nowMs={nowMs}
                onSelectDecision={onSelectDecision}
                onSubmitAnswer={onSubmitAnswer}
              />
            ))}

            {snoozed.map((d) => (
              <button
                key={d.id}
                type="button"
                className="snooze-row"
                onClick={() => onSelectDecision(d.id)}
              >
                <ClockIcon size={16} />
                <span className="grow clip">
                  <span className="mono">{d.branch}</span>
                  <i className="dot">·</i>
                  {d.agentName}
                </span>
                <span className="num">
                  Snoozed to {d.snoozedUntil ? formatClockTime(d.snoozedUntil) : 'later'}
                </span>
              </button>
            ))}
          </>
        )}
      </section>
    </>
  );
}
