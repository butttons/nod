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
  const [selectedKeys, setSelectedKeys] = useState<string[]>([]);
  const [freeform, setFreeform] = useState('');
  const [pin, setPin] = useState(true);

  useEffect(() => {
    setSelectedKeys([]);
    setFreeform('');
  }, [decision.id]);

  const toggleKey = (key: string) => {
    setSelectedKeys((curr) =>
      curr.includes(key) ? curr.filter((k) => k !== key) : [...curr, key]
    );
  };

  const canSend = selectedKeys.length > 0 || freeform.trim().length > 0;

  const handleSend = () => {
    if (!canSend) return;
    const trimmed = freeform.trim();
    const chosenOpts = decision.options.filter((o) => selectedKeys.includes(o.key));
    const choiceKeys = chosenOpts.map((o) => o.key);
    onSubmitAnswer(decision, {
      choiceKeys: choiceKeys.length > 0 ? choiceKeys : undefined,
      optionKey: choiceKeys.length > 0 ? choiceKeys.join(', ') : undefined,
      optionId: chosenOpts.length === 1 ? chosenOpts[0].id : undefined,
      label: chosenOpts.length > 0 ? chosenOpts.map((o) => o.label).join(' + ') : undefined,
      text: trimmed || undefined,
      pin,
      pinTtl: pin ? 'forever' : undefined,
    });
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
          <div className="opts" role="group" aria-label="Options">
            {decision.options.map((opt) => {
              const isOn = selectedKeys.includes(opt.key);
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={isOn}
                  className={`opt ${isOn ? 'is-on' : ''}`}
                  onClick={() => toggleKey(opt.key)}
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
            aria-label="Add a note or reply"
            placeholder="Add a note or reply…"
            value={freeform}
            onChange={(e) => setFreeform(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && canSend) {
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
          disabled={!canSend}
        >
          Send Nod
        </button>
      </footer>
    </>
  );
}
