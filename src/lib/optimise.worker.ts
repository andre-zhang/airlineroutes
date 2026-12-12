// Runs the rotations optimiser off the main thread so the page stays responsive.
import { loadAirports } from './airports';
import { buildRotations, optimiseRetime } from './rotations';
import type { Airline } from './types';

export interface OptimiseRequest {
  airline: Airline;
  month: number;
  budgetMs: number;
}
export type OptimiseMessage =
  | { type: 'progress'; done: number; aircraft: number }
  | { type: 'done'; retime: Airline['retime']; rotations: Airline['rotations'] }
  | { type: 'error'; message: string };

const post = (m: OptimiseMessage) => (self as unknown as Worker).postMessage(m);

self.onmessage = async (e: MessageEvent<OptimiseRequest>) => {
  try {
    const { airline, month, budgetMs } = e.data;
    const db = await loadAirports();
    const retime = optimiseRetime({ ...airline, retime: undefined }, db, month, budgetMs, (done, aircraft) => post({ type: 'progress', done, aircraft }));
    const rotations = buildRotations({ ...airline, retime }, db, month);
    post({ type: 'done', retime, rotations });
  } catch (err) {
    post({ type: 'error', message: (err as Error).message });
  }
};
