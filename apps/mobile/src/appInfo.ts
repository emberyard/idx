import type { AppIdentity } from '@idx/phone-core';
import { deviceInfo } from './deviceInfo';

/** IDX-746: the app's own version, sent to the Mac at pairing and in every handshake. A test keeps it equal to `app.json`. */
export const APP_VERSION = '0.1.60';

export const APP_IDENTITY: AppIdentity = { client: 'native', appVersion: APP_VERSION, device: { ...deviceInfo() } };
