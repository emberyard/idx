import { HOST_BIND_ADDRESS_DESKTOP } from '@idx/protocol/config-desktop';
import type { HostInfo } from '../../shared/bridge';
import type { HostEndpoint } from './supervisor';

/** ws URL including the bearer token. Never log the return value. */
export function hostSocketUrl(e: HostEndpoint): string {
  return `ws://${HOST_BIND_ADDRESS_DESKTOP}:${e.port}/?token=${encodeURIComponent(e.token)}`;
}

export function toHostInfo(e: HostEndpoint): HostInfo {
  return { url: hostSocketUrl(e), port: e.port, token: e.token };
}
