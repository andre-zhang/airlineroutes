// Click-to-sort table columns. Give each sortable column a key and a function
// that reads its value from a row; `th` renders the header, `sorted` the rows.
// First click sorts ascending (A→Z, low→high), the next click reverses it.
// Empty values always go last. The sort is stable, so equal rows keep the
// table's own order.

import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';

export type SortVal = string | number | null | undefined;
export type SortState = { key: string; dir: 1 | -1 } | null;

const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });

export function compareVals(a: SortVal, b: SortVal): number {
  const ea = a === null || a === undefined || a === '' || (typeof a === 'number' && Number.isNaN(a));
  const eb = b === null || b === undefined || b === '' || (typeof b === 'number' && Number.isNaN(b));
  if (ea || eb) return ea === eb ? 0 : ea ? 1 : -1;
  if (typeof a === 'number' && typeof b === 'number') return a - b;
  return collator.compare(String(a), String(b));
}

export function sortRows<T>(rows: readonly T[], val: ((r: T) => SortVal) | undefined, dir: 1 | -1): T[] {
  if (!val) return [...rows];
  return rows
    .map((r, i) => ({ r, i, v: val(r) }))
    .sort((x, y) => {
      const ex = x.v === null || x.v === undefined || x.v === '';
      const ey = y.v === null || y.v === undefined || y.v === '';
      if (ex || ey) return ex === ey ? x.i - y.i : ex ? 1 : -1; // empties last either way
      return compareVals(x.v, y.v) * dir || x.i - y.i;
    })
    .map((x) => x.r);
}

export function useSort<T>(rows: readonly T[], cols: Record<string, (r: T) => SortVal>, initial: SortState = null) {
  const [sort, setSort] = useState<SortState>(initial);
  const sorted = useMemo(
    () => (sort ? sortRows(rows, cols[sort.key], sort.dir) : [...rows]),
    // cols is usually an inline object; rows and the sort decide the order.
    [rows, sort], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const click = (key: string) =>
    setSort((s) => {
      if (s?.key === key) return { key, dir: (-s.dir) as 1 | -1 };
      return { key, dir: 1 };
    });
  const th = (key: string, label: ReactNode, className = '', title?: string) => (
    <SortTh key={key} label={label} className={className} title={title} dir={sort?.key === key ? sort.dir : 0} onClick={() => click(key)} />
  );
  return { sorted, sort, th, setSort };
}

export function SortTh({ label, className = '', title, dir, onClick }: { label: ReactNode; className?: string; title?: string; dir: 1 | -1 | 0; onClick: () => void }) {
  return (
    <th
      className={`sortable ${className}`}
      title={title}
      aria-sort={dir === 1 ? 'ascending' : dir === -1 ? 'descending' : 'none'}
      tabIndex={0}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onClick();
        }
      }}
    >
      {label}
      <span className="sort-ind" aria-hidden>
        {dir === 1 ? ' ↑' : dir === -1 ? ' ↓' : ''}
      </span>
    </th>
  );
}
