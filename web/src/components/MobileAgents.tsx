import type { HostGroup } from '../types';

interface MobileAgentsProps {
  hostGroups: HostGroup[];
  onFilterByHost: (host: string) => void;
  onFilterByAgent: (host: string, agentName: string) => void;
}

export function MobileAgents({ hostGroups, onFilterByHost, onFilterByAgent }: MobileAgentsProps) {
  const totalAgents = hostGroups.reduce((s, h) => s + h.agentCount, 0);

  return (
    <>
      <header className="m-top">
        <h1 className="title">Agents</h1>
        <span className="m-top-meta num">
          {hostGroups.length} hosts · {totalAgents} agents
        </span>
      </header>

      <section className="m-list scroll" aria-label="Fleet hierarchy">
        {hostGroups.length === 0 ? (
          <div className="empty-state">
            <span className="empty-led" />
            <h2>No fleet heartbeats yet</h2>
            <p>Agents will appear here as they connect or raise decisions.</p>
          </div>
        ) : (
          hostGroups.map((hg) => (
            <div className="m-host-card" key={hg.host}>
              <button
                type="button"
                className="m-host-hd"
                onClick={() => onFilterByHost(hg.host)}
              >
                <i
                  className={`led ${hg.waitingCount > 0 ? 'wait' : hg.status === 'online' ? 'on' : ''}`}
                />
                <span className="mono">{hg.host}</span>
                {hg.waitingCount > 0 ? (
                  <span className={`ct ${hg.blockingCount === 0 ? 'soft' : ''}`}>{hg.waitingCount}</span>
                ) : (
                  <span className="cnt num">{hg.agentCount}</span>
                )}
              </button>

              {hg.agents.map((ag) => {
                const depth = Math.min(2, ag.depth ?? 0);
                const waiting = (ag.waitingBlocking ?? 0) + (ag.waitingAsync ?? 0);
                return (
                  <button
                    key={ag.id}
                    type="button"
                    className="m-agent-row"
                    style={{ paddingLeft: 14 + depth * 18 }}
                    onClick={() => onFilterByAgent(hg.host, ag.name)}
                  >
                    <i
                      className={`led ${ag.status === 'waiting' ? 'wait' : ag.status === 'running' ? 'on' : ''}`}
                    />
                    <div className="m-agent-meta">
                      <span className="m-agent-name clip">{ag.name}</span>
                      {(ag.repo || ag.branch) && (
                        <span className="m-agent-chip clip">
                          {ag.repo}
                          {ag.branch && <em>{ag.branch}</em>}
                        </span>
                      )}
                    </div>
                    {waiting > 0 ? (
                      <span className={`ct ${(ag.waitingBlocking ?? 0) === 0 ? 'soft' : ''}`}>
                        {waiting}
                      </span>
                    ) : (
                      <small style={{ fontSize: 11, color: 'var(--text-3)' }}>
                        {ag.status === 'running' ? 'running' : 'idle'}
                      </small>
                    )}
                  </button>
                );
              })}
            </div>
          ))
        )}
      </section>
    </>
  );
}
