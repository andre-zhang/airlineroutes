import type { ReactNode } from 'react';
import { linkHandler } from '../router';

/** An airport's name or code, linking to its page on the Airports tab. */
export function AirportLink({ slug, code, children, className }: { slug: string; code: string; children: ReactNode; className?: string }) {
  const to = `/${slug}/airports/${code}`;
  return (
    <a
      className={className ? `ap-link ${className}` : 'ap-link'}
      href={to}
      onClick={(e) => {
        // Inside clickable rows and cards: open the airport, not the row.
        e.stopPropagation();
        linkHandler(to)(e);
      }}
      onKeyDown={(e) => e.stopPropagation()}
    >
      {children}
    </a>
  );
}
