import { LABS, PRODUCT_NAME, TRUST } from './config.js';

/** IDX-205: the one-page handover (`docs/KT.md`). */

/** A Settings page: an id the window already opens. */
export interface GuideSettingsPage { id: string; label: string }

/**
 * One-page handover. `screenList` is the Settings list on screen; `storedPages` names each stored page id.
 * Both are passed in by the test from the renderer nav, so a renamed page fails the test.
 */
export function renderKnowledgeTransfer(screenList: readonly GuideSettingsPage[], storedPages: readonly GuideSettingsPage[]): string {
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
  lines.push('- Shortcut rows: `SHORTCUTS` in the same file. Menus and Settings read that list. Do not type a key anywhere else.');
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
  lines.push('## How to run live tests');
  lines.push('');
  lines.push('- Build first: `pnpm build`.');
  lines.push('- One suite: `pnpm live:<name>`. Layout is `pnpm live:layout`.');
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
