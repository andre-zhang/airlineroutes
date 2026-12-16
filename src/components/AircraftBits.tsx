import type { Cabin } from '../lib/types';
import { linkHandler } from '../router';
import { ymdString, type YMD } from '../lib/time';

const CLASS = { j: 'J', w: 'W', y: 'Y' } as const;

/** An aircraft's page; with a date, the plan for that date's season. */
export const aircraftHref = (slug: string, tail: string, date?: YMD) => `/${slug}/aircraft/${encodeURIComponent(tail)}${date ? `?date=${ymdString(date)}` : ''}`;

/** A registration, linking to its aircraft page. */
export function TailLink({ slug, tail, date, className }: { slug: string; tail: string; date?: YMD; className?: string }) {
  const href = aircraftHref(slug, tail, date);
  return (
    <a
      className={className ? `${className} tail-link` : 'tail-link'}
      href={href}
      onClick={(e) => {
        e.stopPropagation();
        linkHandler(href)(e);
      }}
    >
      {tail}
    </a>
  );
}

/** Business / premium economy / economy seats as a bar. */
export function CabinBar({ cabin }: { cabin: Cabin }) {
  const total = (cabin.j || 0) + (cabin.w || 0) + (cabin.y || 0);
  return (
    <div className="cabin-bar" aria-label={`${total} seats`}>
      {(['j', 'w', 'y'] as const)
        .filter((k) => cabin[k])
        .map((k) => (
          <span key={k} className={`cb-${k}`} style={{ flexGrow: cabin[k] }}>
            {CLASS[k]} {cabin[k]}
          </span>
        ))}
    </div>
  );
}
