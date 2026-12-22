import { CALM_PROTO, type CalmProtoPart } from '@idx/protocol/config-calm-proto';
import { useSyncExternalStore } from 'react';

/**
 * ticket 1877 (prototype, not for merge): one switch per part of the calmer main screen, all off by default. The capture script sets
 * `data-proto="details turn sidebar box"` on the root element and fires the event; nothing in the app sets it.
 */
const read = (): string => document.documentElement.dataset.proto ?? '';
const subscribe = (cb: () => void): (() => void) => {
  window.addEventListener(CALM_PROTO.event, cb);
  return () => window.removeEventListener(CALM_PROTO.event, cb);
};
export function useProto(part: CalmProtoPart): boolean {
  return useSyncExternalStore(subscribe, read, () => '').split(' ').includes(part);
}
