import { useMemo, useState } from 'react';
import type { DecisionDiff } from '../types';
import { ChevronDown, ChevronUp } from './Icons';

interface DiffViewerProps {
  diff?: DecisionDiff;
  payload?: unknown;
  mode: 'mobile' | 'desktop';
}

interface ParsedLine {
  kind: 'add' | 'del' | 'ctx';
  lineNo: number | string;
  text: string;
}

function parseLines(diff: DecisionDiff): ParsedLine[] {
  const rawLines = diff.lines.split('\n');
  let num = diff.startLine ?? 1;
  return rawLines.map((line) => {
    if (line.startsWith('+') && !line.startsWith('+++')) {
      const entry: ParsedLine = { kind: 'add', lineNo: num, text: line };
      num += 1;
      return entry;
    }
    if (line.startsWith('-') && !line.startsWith('---')) {
      return { kind: 'del', lineNo: num, text: line };
    }
    const entry: ParsedLine = { kind: 'ctx', lineNo: num, text: line };
    num += 1;
    return entry;
  });
}

export function DiffViewer({ diff, payload, mode }: DiffViewerProps) {
  const [open, setOpen] = useState(true);
  const [tab, setTab] = useState<'diff' | 'payload'>(diff ? 'diff' : 'payload');

  const lines = useMemo(() => (diff ? parseLines(diff) : []), [diff]);
  const hasPayload = payload !== undefined;

  if (!diff && !hasPayload) return null;

  if (mode === 'mobile') {
    if (!diff) return null;
    return (
      <div className="diff">
        <header
          role="button"
          tabIndex={0}
          onClick={() => setOpen((v) => !v)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setOpen((v) => !v);
            }
          }}
          style={{ cursor: 'pointer' }}
        >
          <span className="mono clip grow">{diff.file}</span>
          <span className="mono add">+{diff.added}</span>
          <span className="mono del">−{diff.removed}</span>
          {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </header>
        {open && (
          <pre>
            {lines.map((l, idx) => (
              <span key={idx} className={l.kind === 'add' ? 'a' : l.kind === 'del' ? 'd' : ''}>
                {l.text}
              </span>
            ))}
          </pre>
        )}
      </div>
    );
  }

  return (
    <div className="diff">
      <header>
        <span className="mono clip">{diff?.file ?? 'payload.json'}</span>
        {diff && hasPayload && (
          <span className="tb">
            <button
              type="button"
              className={tab === 'diff' ? 'is-on' : ''}
              onClick={() => setTab('diff')}
            >
              Diff
            </button>
            <button
              type="button"
              className={tab === 'payload' ? 'is-on' : ''}
              onClick={() => setTab('payload')}
            >
              Payload
            </button>
          </span>
        )}
        <span className="grow" />
        {diff && tab === 'diff' && (
          <>
            <span className="mono add">+{diff.added}</span>
            <span className="mono del">−{diff.removed}</span>
          </>
        )}
      </header>
      {tab === 'diff' && diff ? (
        <pre>
          {lines.map((l, idx) => (
            <span key={idx} className={l.kind === 'add' ? 'a' : l.kind === 'del' ? 'd' : ''}>
              <i>{l.lineNo}</i>
              {l.text}
            </span>
          ))}
        </pre>
      ) : (
        <pre>
          {JSON.stringify(payload ?? {}, null, 2)
            .split('\n')
            .map((line, idx) => (
              <span key={idx}>
                <i>{idx + 1}</i>
                {line}
              </span>
            ))}
        </pre>
      )}
    </div>
  );
}
