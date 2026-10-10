import { hostUrl } from '@idx/protocol/config';
import type { HostInfo } from '../../shared/bridge';
import type { HostEndpoint } from './supervisor';

/** ws URL including the bearer token. Never log the return value. */
export function hostSocketUrl(e: HostEndpoint): string {
  return hostUrl(e.port, e.token);
}

export function toHostInfo(e: HostEndpoint): HostInfo {
  return { url: hostSocketUrl(e), port: e.port, token: e.token };
}
