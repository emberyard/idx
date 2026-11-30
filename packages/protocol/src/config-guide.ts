import { keysFor, LABS, NEEDS_YOU, PERMISSION_MODES, PRODUCT_NAME, SHORTCUTS, TRUST, type ShortcutId } from './config.js';

/**
 * IDX-205: the in-app guide and the one-page handover (`docs/KT.md`).
 * Prose never spells a key. Keys come from `SHORTCUTS` via `keysFor`. Settings ids are pages the window can open.
 */
export const GUIDE = {
  labId: 'help.guide',
  menuLabel: 'Guide',
  menuCommand: 'in-app-guide',
  title: 'Guide',
  close: 'Close',
  palette: 'Guide',
  openSettings: 'Open in Settings',
  settingsRow: 'Guide',
  settingsHint: 'A short tour. Each key is the one in the shortcut list.',
  off: 'The guide is off. Turn it on in Settings, under Labs.',
  topics: [
    {
      id: 'windows',
      title: 'Windows and projects',
      lines: [
        'A window holds project tabs. A project is a folder on this Mac.',
        'Add a folder, open another window, or open Projects. Switch project or chat without leaving the keyboard. The first nine open projects have number keys. The first nine chats in the sidebar have their own.',
      ],
      shortcuts: ['window.new', 'project.open', 'projects.go', 'project.quickSwitch', 'project.switch', 'session.switch'] as const satisfies readonly ShortcutId[],
      settings: 'general',
    },
    {
      id: 'chats',
      title: 'Chats and drafts',
      lines: [
        'A new chat starts empty. Text in the box is a draft: it is not sent until you press Enter.',
        'Stash puts the draft aside and brings it back from an empty box. Press Esc twice to clear the box. Up brings the last draft back.',
      ],
      shortcuts: ['chat.new', 'composer.stash', 'composer.clearDraft', 'composer.send'] as const satisfies readonly ShortcutId[],
      settings: 'chats',
    },
    {
      id: 'approvals',
      title: 'Approvals and trust levels',
      lines: [
        `The mode on a chat is one of: ${PERMISSION_MODES.map((m) => m.label).join(', ')}.`,
        'When a card is waiting, the number keys allow once, always allow, or deny. Trust for a folder is its own Settings page.',
      ],
      shortcuts: ['permission.allow', 'permission.always', 'permission.deny', 'composer.cycleMode'] as const satisfies readonly ShortcutId[],
      settings: 'permissions',
    },
    {
      id: 'needs-you',
      title: NEEDS_YOU.label,
      lines: [
        `${NEEDS_YOU.label} means a chat is waiting: ${NEEDS_YOU.cause.permission}, ${NEEDS_YOU.cause.question}, or ${NEEDS_YOU.cause.error}.`,
        'Jump to the next or previous one from anywhere. Nothing in that list is approved for you.',
      ],
      shortcuts: ['attention.next', 'attention.prev'] as const satisfies readonly ShortcutId[],
      settings: 'general',
    },
    {
      id: 'usage',
      title: 'Usage',
      lines: [
        'Usage is what each agent reported for an account: how much was used and when it resets. A figure the app works out is marked estimated.',
        'There is no key for this page. Open it from Settings.',
      ],
      shortcuts: [] as const satisfies readonly ShortcutId[],
      settings: 'usage',
    },
    {
      id: 'phone',
      title: 'Phone',
      lines: [
        'The phone pairs with this Mac and reads the same chats. Allow and deny still follow the risk on the card.',
        'There is no key for pairing. The page is in Settings.',
      ],
      shortcuts: [] as const satisfies readonly ShortcutId[],
      settings: 'phone',
    },
    {
      id: 'labs',
      title: LABS.section,
      lines: [
        'Labs holds switches for behaviour that is still new. Each one is Off, Limited, or On. Off keeps what it already made.',
        `${LABS.features.length} switches are registered. This guide is one of them and ships On. There is no key for the Labs page.`,
      ],
      shortcuts: [] as const satisfies readonly ShortcutId[],
      settings: 'labs',
    },
    {
      id: 'shortcuts',
      title: 'Shortcuts',
      lines: [
        'Every key in the app is one row in the shortcut list. The keyboard-shortcuts page is that full list, with search.',
        'The keys named above are read from that same list. Change the list and this guide follows.',
      ],
      shortcuts: ['shortcuts.guide', 'settings.open'] as const satisfies readonly ShortcutId[],
      settings: 'shortcuts',
    },
  ],
} as const;

export type GuideTopicId = (typeof GUIDE.topics)[number]['id'];

/** A Settings page the guide may link to: an id the window already opens. */
export interface GuideSettingsPage { id: string; label: string }

/**
 * One-page handover. `screenList` is the Settings list on screen; `storedPages` names each stored page id.
 * Both are passed in by the test from the renderer nav, so a renamed page fails the test.
 */
export function renderKnowledgeTransfer(screenList: readonly GuideSettingsPage[], storedPages: readonly GuideSettingsPage[], alsoPages: readonly string[] = []): string {
  const pageIds = new Set<string>([...screenList.map((p) => p.id), ...storedPages.map((p) => p.id), ...alsoPages]);
  for (const topic of GUIDE.topics) {
    if (!pageIds.has(topic.settings)) throw new Error(`guide topic ${topic.id} links to unknown settings page ${topic.settings}`);
    for (const id of topic.shortcuts) if (!SHORTCUTS.some((s) => s.id === id)) throw new Error(`guide topic ${topic.id} names unknown shortcut ${id}`);
  }
  const lines: string[] = [];
  lines.push(`# Handover`);
  lines.push('');
  lines.push(`How ${PRODUCT_NAME} is built, where the words live, how to run a live test, and how a release goes out. One page.`);
  lines.push('');
  lines.push('## How it is built');
  lines.push('');
  lines.push('- `apps/desktop` is the Mac app (Electron). It owns windows and menus.');
  lines.push('- `apps/renderer` is the window UI.');
  lines.push('- `apps/host` is the local service: the database, chats, and the agents. It talks to the window over RPC.');
  lines.push('- `packages/protocol` is the shared contract: message shapes, RPC names, and every user-facing word and limit.');
  lines.push('- `packages/adapter-*` is one package per agent. `apps/phone` is the browser phone. `apps/mobile` is the native phone app.');
  lines.push('');
  lines.push('## Where config lives');
  lines.push('');
  lines.push('- Words, limits and the shortcut list: `packages/protocol/src/config.ts`. Smaller areas have their own `config-*.ts` beside it.');
  lines.push(`- Labs switches: \`LABS.features\` in that file (${LABS.features.length} now). A saved switch is a row in the host settings table, key \`lab:<id>\`. No database migration.`);
  lines.push('- Shortcut rows: `SHORTCUTS` in the same file. Menus, Settings and this guide read that list. Do not type a key anywhere else.');
  lines.push('');
  lines.push('### Labs switches');
  lines.push('');
  for (const f of LABS.features) lines.push(`- ${f.name} (\`${f.id}\`) ships ${f.ships}${f.retired ? ', retired' : ''}`);
  lines.push('');
  lines.push('### Settings, the list on screen (SETTINGS_LOOK)');
  lines.push('');
  for (const p of screenList) lines.push(`- ${p.label} (\`${p.id}\`)`);
  lines.push('');
  lines.push('### Settings pages by stored id (SETTINGS_PAGES)');
  lines.push('');
  for (const p of storedPages) lines.push(`- ${p.label} (\`${p.id}\`)`);
  lines.push('');
  lines.push('### Keys the guide names');
  lines.push('');
  for (const topic of GUIDE.topics) {
    const keys = topic.shortcuts.map((id) => `${id} ${keysFor(id)}`).join(', ');
    lines.push(`- ${topic.title} → Settings \`${topic.settings}\`${keys ? `: ${keys}` : ': no key'}`);
  }
  lines.push('');
  lines.push('## How to run live tests');
  lines.push('');
  lines.push('- Build first: `pnpm build`.');
  lines.push('- One suite: `pnpm live:<name>`. The guide suite is `pnpm live:guide`. Layout is `pnpm live:layout`.');
  lines.push('- Windows stay hidden. The suite uses a scratch data folder and a fake agent. It does not touch your own data.');
  lines.push('- Unit tests: `pnpm typecheck` and `pnpm test`.');
  lines.push('');
  lines.push('## Release');
  lines.push('');
  lines.push('- A feature PR may add `packages/protocol/changelog.d/<ticket>.json` (not required). It does not edit the unreleased changelog entry and it does not bump the version.');
  lines.push('- The version bump is its own PR. `node scripts/release/release.mjs <version> --ticket <ticket>` folds the fragments, runs the checks, opens the PR, and tags after CI is green.');
  lines.push('- The steps in full are in `docs/DEVELOPING.md` under Release.');
  lines.push(`- ${TRUST.section} and ${LABS.section} are Settings pages, not release gates.`);
  lines.push('');
  return lines.join('\n');
}
