import { countSeasonUse, formatMonths, MONTHS, uid } from '../lib/schedule';
import type { Airline, Season } from '../lib/types';
import type { Update } from './AirlinePage';
import { useSort } from '../lib/useSort';

export function SeasonsTab({ airline, update }: { airline: Airline; update: Update }) {
  const set = (id: string, fn: (s: Season) => Season) =>
    update((a) => ({ ...a, seasons: a.seasons.map((s) => (s.id === id ? fn(s) : s)) }));

  const remove = (s: Season) => {
    const n = countSeasonUse(airline, s.id);
    if (n && !confirm(`${s.name} is used by ${n} seasonal service${n === 1 ? '' : 's'}. Delete the season and those services?`)) return;
    update((a) => ({
      ...a,
      seasons: a.seasons.filter((x) => x.id !== s.id),
      routes: a.routes.map((r) => (r.supplements.some((x) => x.seasonId === s.id) ? { ...r, supplements: r.supplements.filter((x) => x.seasonId !== s.id) } : r)),
    }));
  };

  const cols: Record<string, (s: Season) => string | number> = {
    name: (s) => s.name,
    period: (s) => s.months[0] ?? 99,
    used: (s) => countSeasonUse(airline, s.id),
  };
  MONTHS.forEach((m, i) => (cols[m] = (s) => (s.months.includes(i + 1) ? 0 : 1))); // in season first
  const sSort = useSort(airline.seasons, cols);

  return (
    <div className="page seasons">
      <h2>Seasons</h2>
      <div className="scroll-x"><table className="list seasons-table">
        <thead>
          <tr>
            {sSort.th('name', 'Name')}
            {MONTHS.map((m) => sSort.th(m, m, 'month'))}
            {sSort.th('period', 'Period')}
            {sSort.th('used', 'Used', 'num')}
            <th />
          </tr>
        </thead>
        <tbody>
          {sSort.sorted.map((s) => (
            <tr key={s.id}>
              <td>
                <input
                  value={s.name}
                  aria-label="Season name"
                  onChange={(e) => set(s.id, (x) => ({ ...x, name: e.target.value }))}
                  onBlur={(e) => !e.target.value.trim() && set(s.id, (x) => ({ ...x, name: 'Untitled season' }))}
                />
              </td>
              {MONTHS.map((m, i) => {
                const on = s.months.includes(i + 1);
                return (
                  <td key={m} className="month">
                    <button
                      className={`month-toggle${on ? ' on' : ''}`}
                      aria-pressed={on}
                      aria-label={`${s.name} ${m}`}
                      onClick={() =>
                        set(s.id, (x) => ({
                          ...x,
                          months: on ? x.months.filter((v) => v !== i + 1) : [...x.months, i + 1].sort((a, b) => a - b),
                        }))
                      }
                    />
                  </td>
                );
              })}
              <td className="muted">{formatMonths(s.months)}</td>
              <td className="num">{countSeasonUse(airline, s.id)}</td>
              <td className="num">
                <button className="link danger" onClick={() => remove(s)}>
                  Delete
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table></div>
      <button onClick={() => update((a) => ({ ...a, seasons: [...a.seasons, { id: uid(), name: 'New season', months: [] }] }))}>+ Season</button>
    </div>
  );
}
