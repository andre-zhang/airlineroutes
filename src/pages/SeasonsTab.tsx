import { countSeasonUse, formatMonths, MONTHS, uid } from '../lib/schedule';
import type { Airline, Season } from '../lib/types';
import type { Update } from './AirlinePage';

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

  return (
    <div className="page seasons">
      <h2>Seasons</h2>
      <div className="scroll-x"><table className="list seasons-table">
        <thead>
          <tr>
            <th>Name</th>
            {MONTHS.map((m) => (
              <th key={m} className="month">
                {m}
              </th>
            ))}
            <th>Period</th>
            <th className="num">Used</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {airline.seasons.map((s) => (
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
