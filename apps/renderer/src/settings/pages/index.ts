import type { ComponentType } from 'react';
import type { SettingsSection } from '../../store/store';
import { About } from './about';
import { Accounts } from './accounts';
import { Appearance } from './appearance';
import { Capabilities } from './capabilities';
import { Connections } from './connections';
import { Data } from './data';
import { Diagnostics } from './diagnostics';
import { General } from './general';
import { Keyboard } from './keyboard';
import { Labs } from './labs';
import { Notifications } from './notifications';
import { Phone } from './phone';
import { Rules } from './rules';
import { Trust } from './trust';

/** Settings pages: the capability list, 10 entries, and the 3 of Advanced. One body each. */
export const PAGES: Readonly<Record<SettingsSection, ComponentType>> = {
  capabilities: Capabilities, general: General, notifications: Notifications, appearance: Appearance, shortcuts: Keyboard, profiles: Accounts, connections: Connections, phone: Phone,
  rules: Rules, permissions: Trust, data: Data, labs: Labs, diagnostics: Diagnostics, about: About,
};
