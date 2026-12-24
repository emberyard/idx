import { VIEWER } from '@idx/protocol/config-viewer';

/** ticket 1899: where the person was in a file (scroll and picture zoom), so stepping away and back, or a refresh, never loses the place. This run only. */
export type Zoom = 'fit' | number;
export interface Place { top: number; left: number; zoom: Zoom }
const places = new Map<string, Place>();
export const placeOf = (path: string): Place => places.get(path) ?? { top: 0, left: 0, zoom: 'fit' };
export function keepPlace(path: string, part: Partial<Place>): void {
  const next = { ...placeOf(path), ...part };
  places.delete(path);
  places.set(path, next);
  while (places.size > VIEWER.placesMax) places.delete(places.keys().next().value!);
}
