import { useEffect, useRef, useState } from 'react';

const STEP = 150;

/**
 * Render long tables in batches: the first STEP rows, then more as a sentinel
 * row scrolls into view. Keeps the page light with hundreds of routes.
 */
export function useRowLimit(total: number, resetKey: string, mustShow = 0, initial = STEP) {
  const [limit, setLimit] = useState(Math.max(STEP, initial));
  const [key, setKey] = useState(resetKey);
  if (key !== resetKey) {
    setKey(resetKey);
    setLimit(STEP);
  }
  const sentinel = useRef<any>(null);
  const shown = Math.min(total, Math.max(limit, mustShow));
  const more = shown < total;
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !more) return;
    const io = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) setLimit((l) => l + STEP);
    }, { rootMargin: '400px' });
    io.observe(el);
    return () => io.disconnect();
  }, [more, shown]);
  return { shown, more, sentinel };
}
