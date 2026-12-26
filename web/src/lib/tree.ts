import type { AgentNode, Decision, HostGroup, HostInfo } from '../types';

export function buildHostGroups(
  decisions: Decision[],
  agents: AgentNode[],
  hosts: HostInfo[] = []
): HostGroup[] {
  const pending = decisions.filter((d) => d.status === 'pending');
  const hostMap = new Map<string, Map<string, AgentNode>>();
  const hostStatusMap = new Map<string, 'online' | 'waiting' | 'idle'>();

  const ensureHost = (host: string) => {
    if (!hostMap.has(host)) hostMap.set(host, new Map());
    return hostMap.get(host)!;
  };

  // Seed from explicit API hosts list
  for (const h of hosts) {
    ensureHost(h.host);
    if (h.status) hostStatusMap.set(h.host, h.status);
  }

  // Seed from known agents
  for (const ag of agents) {
    const map = ensureHost(ag.host);
    map.set(ag.id, {
      ...ag,
      waitingBlocking: 0,
      waitingAsync: 0,
    });
  }

  // Merge agents discovered via decisions
  for (const d of pending) {
    const map = ensureHost(d.host);
    const existing =
      (d.agentId && map.get(d.agentId)) ||
      Array.from(map.values()).find((a) => a.name === d.agentName);
    if (existing) {
      existing.status = 'waiting';
      existing.repo = existing.repo || d.repo;
      existing.branch = existing.branch || d.branch;
      if (d.blocking) existing.waitingBlocking = (existing.waitingBlocking ?? 0) + 1;
      else existing.waitingAsync = (existing.waitingAsync ?? 0) + 1;
    } else {
      const id = d.agentId || `${d.host}:${d.agentName}`;
      map.set(id, {
        id,
        name: d.agentName,
        host: d.host,
        repo: d.repo,
        branch: d.branch,
        depth: Math.max(0, Math.min(2, d.lineage.length - 1)),
        status: 'waiting',
        serverId: d.serverId,
        waitingBlocking: d.blocking ? 1 : 0,
        waitingAsync: d.blocking ? 0 : 1,
      });
    }
  }

  // Sort purely dynamically (alphabetical) — zero hardcoded hostnames
  const orderedHosts = Array.from(hostMap.keys()).sort((a, b) => a.localeCompare(b));

  return orderedHosts.map((host) => {
    const list = Array.from(hostMap.get(host)!.values());
    const waitingCount = list.reduce(
      (sum, a) => sum + (a.waitingBlocking ?? 0) + (a.waitingAsync ?? 0),
      0
    );
    const blockingCount = list.reduce((sum, a) => sum + (a.waitingBlocking ?? 0), 0);
    const hasRunning = list.some((a) => a.status === 'running');
    const explicitStatus = hostStatusMap.get(host);
    return {
      host,
      status: waitingCount > 0 ? 'waiting' : hasRunning ? 'online' : explicitStatus ?? 'idle',
      agentCount: list.length,
      waitingCount,
      blockingCount,
      agents: list,
    };
  });
}
