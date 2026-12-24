import { CAPABILITIES_REVISION, CAPABILITIES_SEEN_KEY } from '@idx/protocol/config-default-on';

export const markCapabilitiesSeen = (): void => { try { localStorage.setItem(CAPABILITIES_SEEN_KEY, CAPABILITIES_REVISION); } catch { /* shown again next launch */ } };
