import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * ticket 1569: a plain click on a link or a file opens it INSIDE the app. Another app (the system default, which on some Macs is a code
 * editor) opens only when the person asks: ⌘-click, "Open in editor", "Open in my browser", Reveal, a sign-in link. This guard reads the
 * source and fails when a new call that hands an address or a path to the system appears outside the files below. A new file that needs one
 * must be an explicit-action file: add it here with the reason, and route plain clicks through `openLink` (web) or `openFile` (files).
 */
const here = dirname(fileURLToPath(import.meta.url));
const repo = join(here, '..', '..', '..', '..');
const walk = (dir: string, ext: RegExp): string[] => readdirSync(dir).flatMap((f) => {
  if (f === 'node_modules' || f === 'dist') return [];
  const p = join(dir, f);
  return statSync(p).isDirectory() ? walk(p, ext) : ext.test(f) && !/\.test\./.test(f) ? [p] : [];
});
const callers = (root: string, ext: RegExp, re: RegExp): string[] =>
  walk(join(repo, root), ext).filter((p) => re.test(readFileSync(p, 'utf8'))).map((p) => relative(repo, p).split('\\').join('/')).sort();

describe('ticket 1569: nothing leaves the app on a plain click', () => {
  it('renderer: openExternal is called only by the link router and the explicit-action files', () => {
    expect(callers('apps/renderer/src', /\.tsx?$/, /\bopenExternal\(/)).toEqual([
      'apps/renderer/src/accounts/SignInPanel.tsx', // the sign-in link: always the person's own browser
      'apps/renderer/src/chat/ElicitationCard.tsx', // an MCP server's own sign-in or page, on a button
      'apps/renderer/src/chat/Markdown.tsx', // mailto: the mail app, which IDX has no view for
      'apps/renderer/src/chat/SessionHeader.tsx', // "Open on your phone" (the claude.ai remote link), a menu row
      'apps/renderer/src/host/preload.ts', // the bridge itself
      'apps/renderer/src/links/openLink.ts', // THE web-link router: panel by setting, browser when asked
      'apps/renderer/src/newchat/AgentReadiness.tsx', // first run's "How to install": the agent's own install page
    ]);
  });

  it('renderer: openInEditor is called only where the person chose an editor or the default app', () => {
    expect(callers('apps/renderer/src', /\.tsx?$/, /\bopenInEditor\(/)).toEqual([
      'apps/renderer/src/composer/Composer.tsx', // Ctrl+G: the draft in the editor
      'apps/renderer/src/details/CliLoadedView.tsx', // only the words of a button labelled "Open in <editor>"
      'apps/renderer/src/details/FilePreviews.tsx', // the no-preview card's "Open with default app" button
      'apps/renderer/src/details/FileView.tsx', // the file's Open in menu
      'apps/renderer/src/details/viewer/PageStage.tsx', // the button on the page error view
      'apps/renderer/src/files/openFile.ts', // THE file opener: the editor way is ⌘-click, a menu row or the person's setting
      'apps/renderer/src/host/preload.ts',
      'apps/renderer/src/lib/editor.ts', // the Open in menu and useEditor
      'apps/renderer/src/panel/FilesView.tsx', // the Files tree, only when the setting says editor
    ]);
  });

  it('main: shell.openPath / shell.openExternal live in the shell, window and app files only', () => {
    expect(callers('apps/desktop/src/main', /\.ts$/, /\bshell\.(openPath|openExternal)\(/)).toEqual([
      'apps/desktop/src/main/index.ts',
      'apps/desktop/src/main/shell/electron.ts',
      'apps/desktop/src/main/windows/electron-window.ts',
    ]);
  });

  it('host: only these files start the system `open` command', () => {
    expect(callers('apps/host/src', /\.ts$/, /(execFile|spawn|exec\w*)\(\s*'open'/)).toEqual([
      'apps/host/src/files/reveal.ts', // Reveal / Open in editor, asked for
      'apps/host/src/outputs/outputs-service.ts', // the Outputs page "Open" button
      'apps/host/src/trust/index.ts', // System Settings, on a button
    ]);
  });
});
