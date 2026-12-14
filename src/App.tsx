import { usePath } from './router';
import { Home } from './pages/Home';
import { AirlinePage, type Tab } from './pages/AirlinePage';

const TABS: Tab[] = ['routes', 'fleet', 'seasons', 'details', 'view', 'board', 'rotations', 'flight', 'airports', 'aircraft'];

export function App() {
  const path = usePath();
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  if (!parts.length) return <Home />;
  const [slug, sub, arg] = parts;
  const tab = (TABS as string[]).includes(sub) ? (sub as Tab) : 'routes';
  return <AirlinePage key={slug} slug={slug} tab={tab} arg={arg} />;
}
