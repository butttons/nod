import { Fragment } from 'react';
import type { Decision, HostGroup, WsState } from '../types';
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
  onQuickPick: (decision: Decision, optionId: string, optionKey: string, label: string) => void;
  nowMs: number;
  wsState: WsState;
  activeHostFilter: string | null;
  activeAgentFilter: string | null;
  onClearFilters: () => void;
  blockingCount: number;
  allPendingCount: number;
  isDemo: boolean;
  onLoadDemo: () => void;
  pushAvailable: boolean;
  onEnablePush: () => void;
}

export function MobileInbox({
  decisions,
  snoozed,
  hostGroups,
  filterMode,
  onFilterMode,
  onOpenLog,
  onSelectDecision,
  onQuickPick,
  nowMs,
  wsState,
  activeHostFilter,
  activeAgentFilter,
  onClearFilters,
  blockingCount,
  allPendingCount,
  isDemo,
  onLoadDemo,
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
            {(activeHostFilter || activeAgentFilter) ? (
              <button type="button" className="btn-ghost" onClick={onClearFilters}>
                Clear filter
              </button>
            ) : (
              !isDemo && (
                <button type="button" className="btn-ghost" onClick={onLoadDemo}>
                  Load demo data
                </button>
              )
            )}
          </div>
        ) : (
          <>
            {decisions.map((d) => {
              const isApprove = d.kind === 'approve';
              return (
                <article className="card" key={d.id}>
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
                    <div className="picks">
                      {d.options.slice(0, 3).map((opt, idx) => {
                        const isPrimary = d.blocking && (opt.recommended || idx === 0);
                        return (
                          <button
                            key={opt.id}
                            type="button"
                            className={`pick ${isPrimary ? 'pri' : ''}`}
                            onClick={() => onQuickPick(d, opt.id, opt.key, opt.label)}
                          >
                            {isApprove && idx === 0 ? (
                              <CheckIcon size={16} style={{ strokeWidth: 2.25 }} />
                            ) : !isApprove ? (
                              <span className="k">{opt.key}</span>
                            ) : null}
                            <span className="clip">
                              {opt.shortLabel || opt.label}
                              {opt.recommended && !isApprove && d.blocking ? (
                                <>
                                  {' '}
                                  <small>(Rec)</small>
                                </>
                              ) : null}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </article>
              );
            })}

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
