import { useEffect, useState } from 'react';
import { dayShift, hhmm, mod, parseHhmm, type YMD } from '../lib/time';
import { convertMinutes } from '../lib/timetable';

export type TimeMode = 'local' | 'home';
const KEY = 'airlineroutes:timeMode';
const read = (): TimeMode => (localStorage.getItem(KEY) === 'home' ? 'home' : 'local');

/** Shared across the app and remembered in this browser. */
export function useTimeMode(): [TimeMode, (m: TimeMode) => void] {
  const [mode, setMode] = useState<TimeMode>(read);
  useEffect(() => {
    const on = () => setMode(read());
    window.addEventListener('timemode', on);
    return () => window.removeEventListener('timemode', on);
  }, []);
  const set = (m: TimeMode) => {
    localStorage.setItem(KEY, m);
    window.dispatchEvent(new Event('timemode'));
  };
  return [mode, set];
}

export function TimeToggle({ homeLabel, dark }: { homeLabel: string; dark?: boolean }) {
  const [mode, setMode] = useTimeMode();
  return (
    <span className={`seg${dark ? ' dark' : ''}`} role="group" aria-label="Time zone">
      <button type="button" className={mode === 'local' ? 'on' : ''} aria-pressed={mode === 'local'} onClick={() => setMode('local')}>
        Local
      </button>
      <button type="button" className={mode === 'home' ? 'on' : ''} aria-pressed={mode === 'home'} onClick={() => setMode('home')}>
        {homeLabel}
      </button>
    </span>
  );
}

/** Minutes in the zone being displayed (may fall outside 0–1439). */
export function displayMinutes(min: number, tz: string, mode: TimeMode, homeTz: string, date: YMD): number {
  return mode === 'home' ? convertMinutes(min, tz, homeTz, date) : min;
}

export function Clock({ min, className }: { min: number; className?: string }) {
  const s = dayShift(min);
  return (
    <span className={`clock${className ? ` ${className}` : ''}`}>
      {hhmm(min)}
      {s && <sup>{s}</sup>}
    </span>
  );
}

/** 24-hour HH:MM field. Commits on Enter or blur; invalid input reverts. */
export function TimeInput({ value, onCommit, className, ...rest }: { value: number; onCommit: (min: number) => void; className?: string; 'aria-label': string }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const v = parseHhmm(draft.includes(':') ? draft : draft.replace(/^(\d{1,2})(\d{2})$/, '$1:$2'));
    setDraft(null);
    if (v !== null && v !== mod(value, 1440)) onCommit(v);
  };
  return (
    <input
      {...rest}
      className={`time-input${className ? ` ${className}` : ''}`}
      inputMode="numeric"
      maxLength={5}
      value={draft ?? hhmm(value)}
      onChange={(e) => setDraft(e.target.value)}
      onFocus={(e) => e.target.select()}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        } else if (e.key === 'Escape') setDraft(null);
      }}
    />
  );
}
