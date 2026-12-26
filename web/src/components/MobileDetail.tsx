import { Fragment, useEffect, useState } from 'react';
import type { AnswerPayload, Decision } from '../types';
import { formatCompactElapsed } from '../lib/time';
import { DiffViewer } from './DiffViewer';
import { CheckIcon, ChevronLeft, ClockIcon, PinIcon } from './Icons';

interface MobileDetailProps {
  decision: Decision;
  nowMs: number;
  onBack: () => void;
  onSnooze: (id: string) => void;
  onSubmitAnswer: (decision: Decision, payload: AnswerPayload) => void;
}

export function MobileDetail({
  decision,
  nowMs,
  onBack,
  onSnooze,
  onSubmitAnswer,
}: MobileDetailProps) {
  const recommended = decision.options.find((o) => o.recommended) ?? decision.options[0];
  const [selectedOptionId, setSelectedOptionId] = useState<string>(recommended?.id ?? '');
  const [freeform, setFreeform] = useState('');
  const [pin, setPin] = useState(true);

  useEffect(() => {
    const rec = decision.options.find((o) => o.recommended) ?? decision.options[0];
    setSelectedOptionId(rec?.id ?? '');
    setFreeform('');
  }, [decision.id]);

  const handleSend = () => {
    const trimmed = freeform.trim();
    if (trimmed) {
      onSubmitAnswer(decision, {
        text: trimmed,
        pin,
        pinTtl: pin ? 'forever' : undefined,
      });
      return;
    }
    const chosen = decision.options.find((o) => o.id === selectedOptionId) ?? decision.options[0];
    if (chosen) {
      onSubmitAnswer(decision, {
        optionId: chosen.id,
        optionKey: chosen.key,
        label: chosen.label,
        pin,
        pinTtl: pin ? 'forever' : undefined,
      });
    }
  };

  return (
    <>
      <header className="m-back">
        <button type="button" className="b" onClick={onBack}>
          <ChevronLeft size={22} />
          Inbox
        </button>
        <span className="st num">
          <span className={decision.blocking ? 'state block' : ''}>
            {decision.blocking ? 'Blocking' : 'Async'}
          </span>
          <i className="dot">·</i>
          {formatCompactElapsed(decision.createdAt, nowMs)} ago
        </span>
        <button
          type="button"
          className="icon"
          aria-label="Snooze 15m"
          onClick={() => onSnooze(decision.id)}
        >
          <ClockIcon size={20} />
        </button>
      </header>

      <div className="m-detail-body scroll">
        <section className="lin" aria-label="Agent lineage">
          <div className="nodes">
            {decision.lineage.map((node, i) => (
              <Fragment key={`${node.name}-${i}`}>
                {i > 0 && <hr />}
                <span>
                  <i className={`led ${node.status === 'waiting' ? 'wait' : node.status === 'idle' ? '' : 'on'}`} />
                  {node.host && i === 0 ? `${node.host} ${node.name}` : node.name}
                </span>
              </Fragment>
            ))}
          </div>
          <div className="mono where">
            <span>
              {decision.host} · {decision.repo}
            </span>
            <span className="clip">{decision.branch}</span>
          </div>
        </section>

        <h1>{decision.question}</h1>

        <DiffViewer diff={decision.context?.diff} mode="mobile" />

        {decision.options.length > 0 && (
          <div className="opts" role="radiogroup" aria-label="Options">
            {decision.options.map((opt) => {
              const isOn = selectedOptionId === opt.id && !freeform.trim();
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={isOn}
                  className={`opt ${isOn ? 'is-on' : ''}`}
                  onClick={() => {
                    setSelectedOptionId(opt.id);
                    setFreeform('');
                  }}
                >
                  <span className="k">{opt.key}</span>
                  <span className="grow">
                    <strong>
                      {opt.label}
                      {opt.recommended && <span className="rec">Recommended</span>}
                    </strong>
                    {opt.description && <p>{opt.description}</p>}
                  </span>
                  <span className="radio">
                    {isOn && <CheckIcon size={12} style={{ strokeWidth: 3 }} />}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      <footer className="m-dock">
        <div className="m-reply">
          <input
            aria-label="Reply"
            placeholder="Or tell the agent something else…"
            value={freeform}
            onChange={(e) => setFreeform(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault();
                handleSend();
              }
            }}
          />
        </div>
        <button
          type="button"
          className="m-pin"
          role="switch"
          aria-checked={pin}
          onClick={() => setPin((v) => !v)}
        >
          <PinIcon size={18} />
          <span>Pin decision</span>
          <span className={`switch ${pin ? 'is-on' : ''}`}>
            <i />
          </span>
        </button>
        <button
          type="button"
          className="send"
          onClick={handleSend}
          disabled={!freeform.trim() && !selectedOptionId}
        >
          Send Nod
        </button>
      </footer>
    </>
  );
}
