import { useState } from 'react';
import { aircraftById, aircraftLabel } from '../lib/aircraft';
import { resizeService, MAX_RUNS } from '../lib/schedule';
import type { Per, Service } from '../lib/types';

export function AircraftSelect({
  fleet,
  value,
  onChange,
  km,
  className,
  allowEmpty = true,
  emptyLabel = '—',
  ...rest
}: {
  fleet: string[];
  value: string;
  onChange: (id: string) => void;
  km?: number;
  className?: string;
  allowEmpty?: boolean;
  emptyLabel?: string;
  'aria-label'?: string;
  onKeyDown?: React.KeyboardEventHandler<HTMLSelectElement>;
}) {
  const ids = value && !fleet.includes(value) ? [...fleet, value] : fleet;
  const sel = aircraftById(value);
  const short = km !== undefined && sel && sel.rangeKm < km;
  return (
    <select
      className={`${className || ''}${short ? ' warn' : ''}`}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      title={short ? `Range ${sel!.rangeKm.toLocaleString()} km is short of this route` : undefined}
      {...rest}
    >
      {allowEmpty && <option value="">{emptyLabel}</option>}
      {ids.map((id) => {
        const a = aircraftById(id);
        if (!a) return null;
        const out = km !== undefined && a.rangeKm < km;
        return (
          <option key={id} value={id}>
            {aircraftLabel(id)}
            {out ? ' (out of range)' : ''}
            {!fleet.includes(id) ? ' (not in fleet)' : ''}
          </option>
        );
      })}
    </select>
  );
}

export function FrequencyInput({
  count,
  per,
  onChange,
  onKeyDown,
}: {
  count: number;
  per: Per;
  onChange: (count: number, per: Per) => void;
  onKeyDown?: React.KeyboardEventHandler<HTMLElement>;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = (v: string) => {
    const n = parseInt(v, 10);
    if (Number.isFinite(n) && n >= 1) onChange(Math.min(MAX_RUNS, n), per);
    setDraft(null);
  };
  const step = (d: number) => {
    setDraft(null);
    onChange(Math.max(1, Math.min(MAX_RUNS, count + d)), per);
  };
  return (
    <span className="freq">
      <span className="freq-stepper">
      <button type="button" className="freq-step" aria-label="Fewer flights" disabled={count <= 1} onClick={() => step(-1)}>
        −
      </button>
      <input
        inputMode="numeric"
        type="number"
        min={1}
        max={MAX_RUNS}
        aria-label="Flights"
        value={draft ?? String(count)}
        onChange={(e) => {
          setDraft(e.target.value);
          const n = parseInt(e.target.value, 10);
          if (Number.isFinite(n) && n >= 1 && n <= MAX_RUNS) onChange(n, per);
        }}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={onKeyDown}
      />
      <button type="button" className="freq-step" aria-label="More flights" disabled={count >= MAX_RUNS} onClick={() => step(1)}>
        +
      </button>
      </span>
      <span className="seg freq-per" role="group" aria-label="Per">
        {(['day', 'week'] as const).map((p) => (
          <button key={p} type="button" className={per === p ? 'on' : ''} aria-pressed={per === p} onClick={() => per !== p && onChange(count, p)}>
            per {p}
          </button>
        ))}
      </span>
    </span>
  );
}

export function ServiceEditor<T extends Service>({
  service,
  fleet,
  km,
  onChange,
}: {
  service: T;
  fleet: string[];
  km?: number;
  onChange: (s: T) => void;
}) {
  const [applyId, setApplyId] = useState(() => service.runs.find(Boolean) || fleet[0] || '');
  const label = service.per === 'day' ? 'Daily flight' : 'Weekly flight';
  const allSame = service.runs.every((r) => r === service.runs[0]);
  return (
    <div className="service">
      <div className="field-row">
        <span className="field-label">Flights</span>
        <FrequencyInput
          count={service.count}
          per={service.per}
          onChange={(count, per) => onChange({ ...resizeService(service, count), per })}
        />
      </div>
      {service.count > 1 && (
        <div className="field-row apply-all">
          <span className="field-label">All flights</span>
          <AircraftSelect fleet={fleet} value={applyId} onChange={setApplyId} km={km} allowEmpty emptyLabel="(none)" aria-label="Aircraft for all flights" />
          <button
            type="button"
            disabled={allSame && service.runs[0] === applyId}
            onClick={() => onChange({ ...service, runs: service.runs.map(() => applyId) })}
          >
            Apply to all
          </button>
        </div>
      )}
      <ol className="runs">
        {service.runs.map((id, i) => (
          <li key={i} className="field-row run">
            <span className="field-label">
              {service.count > 1 ? `${label} ${i + 1}` : 'Aircraft'}
            </span>
            <AircraftSelect
              fleet={fleet}
              value={id}
              km={km}
              aria-label={`${label} ${i + 1} aircraft`}
              onChange={(v) => onChange({ ...service, runs: service.runs.map((r, j) => (j === i ? v : r)) })}
            />
          </li>
        ))}
      </ol>
    </div>
  );
}
