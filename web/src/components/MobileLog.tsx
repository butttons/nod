import { useMemo, useState } from 'react';
import type { Decision } from '../types';
import { dayGroupLabel, formatClockTime, formatResumed } from '../lib/time';
import { ChatIcon, PinIcon, SearchIcon } from './Icons';

interface MobileLogProps {
  answered: Decision[];
}

export function MobileLog({ answered }: MobileLogProps) {
  const [query, setQuery] = useState('');

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? answered.filter(
          (d) =>
            d.question.toLowerCase().includes(q) ||
            d.repo.toLowerCase().includes(q) ||
            d.branch.toLowerCase().includes(q) ||
            d.host.toLowerCase().includes(q) ||
            d.agentName.toLowerCase().includes(q) ||
            (d.answer?.label ?? '').toLowerCase().includes(q) ||
            (d.answer?.text ?? '').toLowerCase().includes(q)
        )
      : answered;

    const groups = new Map<string, Decision[]>();
    for (const d of filtered) {
      const label = dayGroupLabel(d.answeredAt || d.createdAt);
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label)!.push(d);
    }
    return Array.from(groups.entries());
  }, [answered, query]);

  return (
    <>
      <header className="m-top">
        <h1 className="title">Log</h1>
        <span className="m-top-meta num">{answered.length} answered</span>
      </header>

      <label className="m-search">
        <SearchIcon size={18} />
        <input
          type="search"
          placeholder="Search decisions, repos, branches"
          aria-label="Search log"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </label>

      <section className="m-list scroll" aria-label="Answered decisions">
        {grouped.length === 0 ? (
          <div className="empty-state">
            <h2>No decisions logged</h2>
            <p>{query ? 'Try a different search term.' : 'Answered decisions will show up here.'}</p>
          </div>
        ) : (
          grouped.map(([groupLabel, items]) => (
            <div key={groupLabel} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <h2 className="log-group-title">{groupLabel}</h2>
              {items.map((d) => {
                const isFreeform = !d.answer?.optionKey && Boolean(d.answer?.text);
                return (
                  <article className="card log-card" key={d.id}>
                    <div className="src">
                      <span className="mono clip">
                        {d.host} · {d.repo} · {d.branch}
                      </span>
                      <time className="num">{formatClockTime(d.answeredAt || d.createdAt)}</time>
                    </div>
                    <h3 className="q">{d.question}</h3>
                    <div className="ans">
                      <span className="badge">
                        {isFreeform ? <ChatIcon size={14} /> : d.answer?.optionKey || '✓'}
                      </span>
                      <span className="clip">
                        {isFreeform
                          ? `“${d.answer?.text}”`
                          : [d.answer?.label || d.answer?.optionKey || 'Answered', d.answer?.text ? `“${d.answer.text}”` : '']
                              .filter(Boolean)
                              .join(' · ')}
                      </span>
                    </div>
                    <div className="log-foot">
                      <span className="res num">{formatResumed(d.resumedMs)}</span>
                      {d.answer?.pinned && (
                        <span className="pin-tag">
                          <PinIcon size={13} />
                          pinned
                        </span>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          ))
        )}
      </section>
    </>
  );
}
