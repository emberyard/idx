import type { ComponentType } from 'react';
import type { SettingsSection } from '../../store/store';
import { About } from './about';
import { Accounts } from './accounts';
import { Appearance } from './appearance';
import { Connections } from './connections';
import { Data } from './data';
import { Diagnostics } from './diagnostics';
import { General } from './general';
import { Keyboard } from './keyboard';
import { Notifications } from './notifications';
import { Phone } from './phone';
import { Rules } from './rules';
import { Trust } from './trust';

/** The Beta features section is drawn inside Chats (General's Advanced fold); its stored page draws nothing of its own. */
const Nothing = () => null;

/** Settings pages: the capability list, 10 entries, and the 3 of Advanced. One body each. */
export const PAGES: Readonly<Record<SettingsSection, ComponentType>> = {
  general: General, notifications: Notifications, appearance: Appearance, shortcuts: Keyboard, profiles: Accounts, connections: Connections, phone: Phone,
  rules: Rules, permissions: Trust, data: Data, labs: Nothing, diagnostics: Diagnostics, about: About,
};
