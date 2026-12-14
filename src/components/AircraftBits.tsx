import type { Cabin } from '../lib/types';
import { linkHandler } from '../router';

const CLASS = { j: 'J', w: 'W', y: 'Y' } as const;

export const aircraftHref = (slug: string, tail: string) => `/${slug}/aircraft/${encodeURIComponent(tail)}`;

/** A registration, linking to its aircraft page. */
export function TailLink({ slug, tail, className }: { slug: string; tail: string; className?: string }) {
  const href = aircraftHref(slug, tail);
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
