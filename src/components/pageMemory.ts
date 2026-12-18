import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { depth } from '../router';

/**
 * Remembers a list page's state (filters, sort, rows loaded, scroll) so that
 * coming Back to it lands where you left. Only Back restores it: the entry's
 * history depth must match, so opening the page fresh starts at the top.
 */
export function usePageMemory<T extends object>(name: string) {
  type Mem = Partial<T> & { y?: number };
  const key = `page:${name}`;
  const [restored] = useState<Mem | undefined>(() => {
    try {
      const m = JSON.parse(sessionStorage.getItem(key) || 'null');
      return m && m.depth === depth() && m.path === location.pathname ? m.data : undefined;
    } catch {
      return undefined;
    }
  });
  const data = useRef<Mem>({ ...(restored || {}) } as Mem);
  const write = () => {
    try {
      sessionStorage.setItem(key, JSON.stringify({ depth: depth(), path: location.pathname, data: data.current }));
    } catch {
      /* storage full or off: nothing to remember */
    }
  };
  const remember = (part: Partial<T>) => {
    data.current = { ...data.current, ...part };
    write();
  };

  // Scroll: put it back once the rows are on the page, then keep track.
  useLayoutEffect(() => {
    const y = restored?.y;
    if (y) {
      window.scrollTo(0, y);
      requestAnimationFrame(() => window.scrollTo(0, y));
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const here = location.pathname;
    let raf = 0;
    const on = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        // Another page may already be showing (scrolled to its own place).
        if (location.pathname !== here) return;
        data.current = { ...data.current, y: Math.round(window.scrollY) };
        write();
      });
    };
    window.addEventListener('scroll', on, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('scroll', on);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return { restored, remember };
}
