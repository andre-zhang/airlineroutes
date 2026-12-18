import { useEffect, useState } from 'react';

// Each history entry made by the app carries its depth, so "back" can tell
// whether there is an earlier page of ours to return to.
export const depth = (): number => (history.state && typeof history.state.depth === 'number' ? history.state.depth : 0);

export function navigate(to: string, replace = false) {
  if (to === location.pathname + location.search) return;
  if (replace) history.replaceState({ depth: depth() }, '', to);
  else history.pushState({ depth: depth() + 1 }, '', to);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

/** Go back to the previous page in the app; with none (e.g. a link opened directly), go to `fallback`. */
export function goBack(fallback: string) {
  if (depth() > 0) history.back();
  else navigate(fallback, true);
}

export function backHandler(fallback: string) {
  return (e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    goBack(fallback);
  };
}

export function usePath(): string {
  const [path, setPath] = useState(location.pathname);
  useEffect(() => {
    const on = () => setPath(location.pathname);
    window.addEventListener('popstate', on);
    on(); // a child may have navigated before this listener was attached
    return () => window.removeEventListener('popstate', on);
  }, []);
  return path;
}

export function linkHandler(to: string) {
  return (e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    navigate(to);
  };
}

/** The query string, re-read on every navigation (e.g. ?date= changing on the same page). */
export function useSearch(): string {
  const [search, setSearch] = useState(location.search);
  useEffect(() => {
    const on = () => setSearch(location.search);
    window.addEventListener('popstate', on);
    on();
    return () => window.removeEventListener('popstate', on);
  }, []);
  return search;
}
