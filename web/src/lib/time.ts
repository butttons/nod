export function formatCompactElapsed(iso: string, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return `${diffSec}s`;
  const min = Math.floor(diffSec / 60);
  if (min < 60) return `${min}m`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h`;
  const d = Math.floor(hr / 24);
  return `${d}d`;
}

export function formatClockElapsed(iso: string, nowMs: number): string {
  const diffSec = Math.max(0, Math.floor((nowMs - new Date(iso).getTime()) / 1000));
  const min = Math.floor(diffSec / 60);
  const sec = diffSec % 60;
  if (min < 60) {
    return `${min}:${sec.toString().padStart(2, '0')}`;
  }
  const hr = Math.floor(min / 60);
  const remMin = min % 60;
  return `${hr}:${remMin.toString().padStart(2, '0')}:${sec.toString().padStart(2, '0')}`;
}

export function formatClockTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d
    .toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', hour12: true })
    .toLowerCase();
}

export function formatResumed(ms?: number): string {
  if (ms === undefined || ms === null || Number.isNaN(ms)) return 'Resumed';
  if (ms < 1000) return `Resumed in ${(ms / 1000).toFixed(1)}s`;
  return `Resumed in ${(ms / 1000).toFixed(1)}s`;
}

export function formatMedianDuration(decisions: { createdAt: string; answeredAt?: string }[]): string {
  const durations: number[] = [];
  for (const d of decisions) {
    if (!d.answeredAt) continue;
    const ms = new Date(d.answeredAt).getTime() - new Date(d.createdAt).getTime();
    if (ms >= 0 && Number.isFinite(ms)) durations.push(ms / 1000);
  }
  if (durations.length === 0) return '—';
  durations.sort((a, b) => a - b);
  const mid = Math.floor(durations.length / 2);
  const sec = durations.length % 2 === 1 ? durations[mid] : (durations[mid - 1] + durations[mid]) / 2;
  if (sec < 60) return `${Math.round(sec)}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m`;
  return `${Math.floor(min / 60)}h`;
}

export function dayGroupLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Earlier';
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTarget = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diffDays = Math.round((startOfToday - startOfTarget) / 86_400_000);
  if (diffDays <= 0) return 'Today';
  if (diffDays === 1) return 'Yesterday';
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export function formatShortTimestamp(iso?: string): string {
  if (!iso) return '';
  const group = dayGroupLabel(iso);
  if (group === 'Today') return formatClockTime(iso);
  return group;
}
