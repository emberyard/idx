import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACCOUNTS, ACCOUNT_WIZARD, ACTION_COPY, GLOSSARY, GOOGLE_ROUTES, YANTRA_IMPORT } from '#config';

/**
 * IDX-457: one name per idea. The old user-visible terms (GLOSSARY.banned) must not reappear in renderer, desktop or protocol
 * copy. Comments are skipped: internal identifiers and notes may still say "quick chat"; the words a person reads may not.
 */
const ROOT = join(__dirname, '..', '..', '..');
// IDX-1529: the two phone apps and their shared logic are read too (the iPhone and the web phone show the same words).
const DIRS = ['apps/renderer/src', 'apps/desktop/src', 'packages/protocol/src', 'apps/mobile/src', 'apps/phone/src', 'packages/phone-core/src'];
const SKIP_FILE = /(\.test\.tsx?|changelog\.ts|\.json)$|\/test\//;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : /\.tsx?$/.test(n) && !SKIP_FILE.test(p) ? [p] : [];
  });
}

/** Source with comments blanked out (strings kept). Good enough for copy: `//` inside a string is rare and only hides, never invents. */
function code(src: string): string[] {
  const noBlock = src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '));
  return noBlock.split('\n').map((l) => l.replace(/(^|\s)\/\/.*$/, '$1'));
}

describe('glossary (IDX-457)', () => {
  it('no old user-visible term appears in renderer, desktop or protocol copy', () => {
    const hits: string[] = [];
    for (const d of DIRS) for (const f of files(join(ROOT, d))) {
      code(readFileSync(f, 'utf8')).forEach((line, i) => {
        // The banned list itself is the one place the old words must be written down.
        if (/GLOSSARY\.banned|^\s*\/quick chat\/i,/.test(line) || (f.endsWith('protocol/src/config.ts') && /^\s*\/.*\/i?,/.test(line))) return;
        for (const re of GLOSSARY.banned) if (re.test(line)) hits.push(`${relative(ROOT, f)}:${i + 1} ${re} ${line.trim().slice(0, 100)}`);
      });
    }
    expect(hits).toEqual([]);
  });

  it('names each idea once', () => {
    expect(GLOSSARY).toMatchObject({ chats: 'Chats', projects: 'Projects', archive: 'Archive', bypass: 'Run without asking', noProject: 'No project', newChatTitle: 'New chat' });
    expect(GLOSSARY.moveToProject).toBe('Move to a project…');
    expect([GLOSSARY.goToProject, GLOSSARY.importFromYantra]).toEqual(['Go to project…', 'Import from Yantra…']); // IDX-469
    expect(YANTRA_IMPORT.copy.command).toBe(YANTRA_IMPORT.copy.menu); // one name for the one action
    expect(ACTION_COPY.noMatch('projects', '  zz ')).toBe('No projects match “zz”.');
    expect(GLOSSARY.chip.mode('Auto', 'auto')).toBe('Mode: Auto');
    expect(GLOSSARY.chip.mode('Ask first', 'ask')).toBe('Ask first');
  });

  it('the coordinators are the CEO and Team Leads, their chats helpers (IDX-1587)', () => {
    expect(GLOSSARY.roles).toEqual({ owner: 'Owner', ceo: 'CEO', teamLead: 'Team Lead', worker: 'helper', workers: 'helpers' });
    const banned = (t: string) => GLOSSARY.banned.some((re) => re.test(t));
    for (const old of ['Master chat', 'Master \u00b7 all projects', 'Master \u00b7 site', 'Back to master', 'Couldn\'t reach the master', 'Master \u203a item']) expect(banned(old), old).toBe(true);
    for (const fine of ['Team Lead \u00b7 site', 'CEO', 'Back to Team Lead', 'Protected: main, master or the default branch.', 'Send working rules to chats']) expect(banned(fine), fine).toBe(false);
  });

  it('keeps the old words for one idea out (ticket 1945)', () => {
    const banned = (t: string) => GLOSSARY.banned.some((re) => re.test(t));
    for (const old of ["label: 'Home'", "'Ready for review'", '2 sub-agents finished', "'Background job'", "menu: 'Snooze'", 'Revert file', "labelShort: 'Shell'", "label: 'Activity'", 'New sandbox', 'Edits only', '2 more Claude logins']) expect(banned(old), old).toBe(true);
    for (const fine of ["keys: ['Home', 'End']", 'your shell start-up file', 'To review', 'Activity comes from']) expect(banned(fine), fine).toBe(false);
  });

  it('names the account ideas once (IDX-292)', () => {
    expect(GLOSSARY).toMatchObject({
      signIn: 'Sign-in', plan: 'Plan', usage: 'Usage', folder: 'Folder', route: 'Route', shareMySetup: 'Share my setup',
    });
    expect(ACCOUNT_WIZARD.copy.signInRow).toBe(GLOSSARY.signIn);
    expect(ACCOUNTS.info.rows.signIn).toBe(GLOSSARY.signIn);
    expect(ACCOUNTS.info.rows.plan).toBe(GLOSSARY.plan);
    expect(ACCOUNTS.info.rows.usage).toBe(GLOSSARY.usage);
    expect(ACCOUNTS.info.rows.route).toBe(GLOSSARY.route);
    expect(GOOGLE_ROUTES.copy.row).toBe(GLOSSARY.route);
    expect(ACCOUNTS.folder.copy.heading).toBe(GLOSSARY.folder);
    expect(ACCOUNTS.share.copy.modes.share).toBe(GLOSSARY.shareMySetup);
  });
  it('no user-facing string in packages/protocol/src/config*.ts uses three dots (use the ellipsis character, U+2026)', () => {
    const dir = join(ROOT, 'packages/protocol/src');
    const hits: string[] = [];
    for (const n of readdirSync(dir)) {
      if (!/^config[^/]*\.ts$/.test(n) || /\.test\.ts$/.test(n)) continue;
      const src = readFileSync(join(dir, n), 'utf8');
      // A small scanner: comments are skipped, spread operators sit outside quotes, `${...}` in a template is code, not copy.
      let line = 1;
      for (let i = 0; i < src.length; i++) {
        const c = src[i]!;
        if (c === '\n') { line++; continue; }
        if (c === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; line++; continue; }
        if (c === '/' && src[i + 1] === '*') { i += 2; while (i < src.length && !(src[i] === '*' && src[i + 1] === '/')) { if (src[i] === '\n') line++; i++; } i++; continue; }
        if (c === '/') { // a regex literal (after an operator or bracket): its quotes are not strings
          let j = i - 1;
          while (j >= 0 && /[ \t]/.test(src[j]!)) j--;
          if (j < 0 || /[(,=:[!&|?{};\n]/.test(src[j]!)) {
            let cls = false;
            for (i++; i < src.length && src[i] !== '\n'; i++) {
              if (src[i] === '\\') i++;
              else if (src[i] === '[') cls = true;
              else if (src[i] === ']') cls = false;
              else if (src[i] === '/' && !cls) break;
            }
          }
          continue;
        }
        if (c !== '"' && c !== "'" && c !== '`') continue;
        let text = '';
        let depth = 0;
        for (i++; i < src.length; i++) {
          const d = src[i]!;
          if (d === '\n') line++;
          if (depth === 0 && d === '\\') { text += src[i + 1] ?? ''; i++; continue; }
          if (c === '`' && depth === 0 && d === '$' && src[i + 1] === '{') { depth = 1; i++; text += ' '; continue; }
          if (depth > 0) { if (d === '{') depth++; else if (d === '}') depth--; continue; }
          if (d === c) break;
          if (d === '\n' && c !== '`') break; // not a string after all (a regex or a stray quote)
          text += d;
        }
        if (text.includes('...')) hits.push(`${n}:${line}  ${text.slice(0, 70)}`);
      }
    }
    expect(hits, 'write the ellipsis character (U+2026), not three dots').toEqual([]);
  });
});
