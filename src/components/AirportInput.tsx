import { forwardRef, useEffect, useId, useImperativeHandle, useRef, useState } from 'react';
import { searchAirports, type Airport, type AirportDb } from '../lib/airports';

interface Props {
  db: AirportDb;
  value: string; // IATA code or ''
  onChange: (iata: string) => void;
  placeholder?: string;
  /** Called after a pick via Enter/Tab/click, so callers can move focus. */
  onPicked?: (iata: string, via: 'enter' | 'tab' | 'click') => void;
  /** Called when Enter is pressed with the field already resolved and the list closed. */
  onSubmit?: () => void;
  exclude?: string;
  className?: string;
  'aria-label'?: string;
}

export interface AirportInputHandle {
  focus: () => void;
  clear: () => void;
}

export function airportLabel(a: Airport | undefined) {
  return a ? `${a.iata} ${a.city || a.name}` : '';
}

export const AirportInput = forwardRef<AirportInputHandle, Props>(function AirportInput(
  { db, value, onChange, placeholder, onPicked, onSubmit, exclude, className, ...rest },
  ref,
) {
  const input = useRef<HTMLInputElement>(null);
  const selected = value ? db.byCode.get(value) : undefined;
  const [text, setText] = useState(airportLabel(selected));
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const listId = useId();
  const picked = useRef(false);

  useImperativeHandle(
    ref,
    () => ({
      focus: () => input.current?.focus(),
      clear: () => {
        setText('');
        setOpen(false);
      },
    }),
    [],
  );

  // Keep text in sync when value changes from outside.
  useEffect(() => {
    if (document.activeElement !== input.current) setText(airportLabel(selected));
    else if (!value) setText('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const resolvedText = airportLabel(selected);
  const typing = open && text !== resolvedText;
  const results = typing ? searchAirports(db, text, 8).filter((a) => a.iata !== exclude) : [];

  function pick(a: Airport, via: 'enter' | 'tab' | 'click') {
    if (picked.current) return;
    picked.current = true;
    setText(airportLabel(a));
    setOpen(false);
    onChange(a.iata);
    onPicked?.(a.iata, via);
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setActive((i) => Math.min(i + 1, Math.max(results.length - 1, 0)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter') {
      if (results.length) {
        e.preventDefault();
        pick(results[Math.min(active, results.length - 1)], 'enter');
      } else if (selected && text === resolvedText) {
        e.preventDefault();
        onSubmit?.();
      }
    } else if (e.key === 'Tab' && !e.shiftKey && results.length) {
      pick(results[Math.min(active, results.length - 1)], 'tab');
    } else if (e.key === 'Escape') {
      setText(resolvedText);
      setOpen(false);
    }
  }

  return (
    <div className={`ac ${className || ''}`}>
      <input
        ref={input}
        value={text}
        placeholder={placeholder}
        aria-label={rest['aria-label']}
        role="combobox"
        aria-expanded={results.length > 0}
        aria-controls={listId}
        aria-autocomplete="list"
        autoComplete="off"
        spellCheck={false}
        onChange={(e) => {
          picked.current = false;
          setText(e.target.value);
          setOpen(true);
          setActive(0);
          if (!e.target.value.trim() && value) onChange('');
        }}
        onFocus={(e) => {
          picked.current = false;
          e.target.select();
        }}
        onBlur={() => {
          if (picked.current) {
            setOpen(false);
            return;
          }
          // If the user typed something and left, take the top hit; otherwise restore.
          if (typing && results.length && text.trim()) pick(results[0], 'tab');
          else setText(text.trim() ? resolvedText : '');
          if (!text.trim() && value) onChange('');
          setOpen(false);
        }}
        onKeyDown={onKeyDown}
      />
      {results.length > 0 && (
        <ul className="ac-list" id={listId} role="listbox">
          {results.map((a, i) => (
            <li
              key={a.iata}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'active' : ''}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(a, 'click');
              }}
              onMouseEnter={() => setActive(i)}
            >
              <b>{a.iata}</b> {a.name}
              <span className="muted">
                {' '}
                {a.city}
                {a.city && ', '}
                {a.countryName}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
});
