import { useSyncExternalStore } from 'react';

/** Phone-sized screens get a view-first layout; editing is tucked behind menus. */
export const MOBILE_QUERY = '(max-width: 760px)';

const mq = typeof window !== 'undefined' ? window.matchMedia(MOBILE_QUERY) : null;
const subscribe = (cb: () => void) => {
  mq?.addEventListener('change', cb);
  return () => mq?.removeEventListener('change', cb);
};

export function useMobile(): boolean {
  return useSyncExternalStore(subscribe, () => !!mq?.matches, () => false);
}

export const isMobile = () => !!mq?.matches;
