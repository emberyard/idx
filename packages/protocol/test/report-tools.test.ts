import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPORT_TOOLS } from '../src/config.js';

// IDX-508: the report kit's delivery gate, catalogue and Confluence helper. Fixtures are built here; nothing touches the network.
type Row = { name: string; ok: boolean; detail: string };
type Gate = {
  GATE: Record<string, unknown>;
  staticChecks: (html: string) => Row[];
  judge: (vp: { name: string; width: number; height: number }, m: Record<string, unknown>) => Row[];
  findChrome: (p?: string) => string | null;
  runGate: (html: string, o?: Record<string, unknown>) => Row[];
  harness: (html: string, vp: { name: string; width: number; height: number }) => string;
  driveScript: (vp: { name: string; width: number; height: number }) => string;
  isNotReady: (data: Record<string, unknown> | null) => boolean;
  parseDump: (dom: string) => Record<string, unknown>;
  takeMeasurement: (read: () => Record<string, unknown>) => Record<string, unknown>;
  verdict: (rows: Row[]) => string;
};
type Cat = {
  CATALOGUE: Record<string, unknown>;
  readReport: (f: string, html: string, mtime: number) => { file: string; title: string; t: number; changed: string };
  renderIndex: (l: ReturnType<Cat['readReport']>[]) => string;
  checkpoint: (dir: string, report: string, at?: string) => string;
  writeIndex: (dir: string) => number;
};
type Pub = {
  PUBLISH: Record<string, unknown>;
  summaryOf: (html: string) => { title: string; tldr: string[]; kpis: { label: string; value: string }[] };
  publish: (o: Record<string, unknown>) => Promise<{ sent: boolean; lines: string[] }>;
  readCredentials: (env: Record<string, string>, flags: Record<string, string>, file: string) => { site: string; email: string; token: string };
};
type Build = { buildChecked: (s: unknown) => string };
const base = new URL('../../../scripts/report-kit/', import.meta.url);
const load = <T>(n: string) => import(new URL(n, base).href) as Promise<T>;
const gate = await load<Gate>('gate.mjs');
const cat = await load<Cat>('catalogue.mjs');
const pub = await load<Pub>('publish-confluence.mjs');
const kit = await load<Build>('build.mjs');
const example = (f: string) => JSON.parse(readFileSync(new URL(`examples/${f}`, base), 'utf8')) as Record<string, unknown>;
const examples = readdirSync(new URL('examples/', base)).filter((f) => f.endsWith('.json'));
const good = kit.buildChecked(example('weekly-usage.json'));
const hasChrome = !!gate.findChrome();

const strip = (o: Record<string, unknown>) => JSON.parse(JSON.stringify(o, (_k, v) => (v instanceof RegExp ? v.source : v)));

describe('IDX-508: the scripts keep the numbers config.ts holds', () => {
  it('gate, catalogue and publish mirrors equal REPORT_TOOLS', () => {
    expect(strip(gate.GATE)).toEqual(strip({ ...REPORT_TOOLS.gate }));
    expect(strip(cat.CATALOGUE)).toEqual(strip({ ...REPORT_TOOLS.catalogue }));
    expect(strip(pub.PUBLISH)).toEqual(strip({ ...REPORT_TOOLS.publish }));
  });
});

describe('IDX-508: delivery gate (no browser)', () => {
  it('every example has a sources and an unknowns section and valid scripts', () => {
    for (const f of examples) {
      const rows = gate.staticChecks(kit.buildChecked(example(f)));
      expect(rows.filter((r) => !r.ok), f).toEqual([]);
    }
  });
  it('fails a report with no sources or unknowns section', () => {
    const spec = example('weekly-usage.json') as { sections: { title: string }[] };
    spec.sections = spec.sections.filter((s) => !/sources/i.test(s.title));
    const rows = gate.staticChecks(kit.buildChecked(spec));
    expect(rows.find((r) => r.name === 'sources section')?.ok).toBe(false);
    expect(rows.find((r) => r.name === 'unknowns section')?.ok).toBe(false);
  });
  it('fails a script that does not parse, and a page with no script', () => {
    const broken = good.replace(/<script>[\s\S]*?<\/script>/, '<script>function ({</script>');
    expect(broken).not.toBe(good);
    const row = gate.staticChecks(broken).find((r) => r.name.startsWith('script'));
    expect(row?.ok).toBe(false);
    expect(row?.detail).toMatch(/script \d/);
    expect(gate.staticChecks(good.replace(/<script>[\s\S]*?<\/script>/g, '')).find((r) => r.name.startsWith('script'))?.ok).toBe(false);
  });
  it('judges overflow, clipping and an empty first screen from the measurements', () => {
    const vp = { name: '390', width: 390, height: 844 };
    const ok = { width: 390, scrollWidth: 390, overflowPage: false, overflowEls: [], clipped: [], firstScreenChars: 600, titleOnScreen: true };
    expect(gate.judge(vp, ok).every((r) => r.ok)).toBe(true);
    const bad = gate.judge(vp, { ...ok, overflowPage: true, scrollWidth: 700, clipped: [{ sel: 'p.x' }], firstScreenChars: 5, emptyMain: true, consoleErrors: ['boom'] });
    expect(bad.map((r) => r.ok)).toEqual([false, false, false, false, false]);
    expect(bad[3]?.detail).toContain('empty');
    expect(bad[4]?.detail).toContain('boom');
    expect(gate.verdict(gate.judge(vp, ok))).toMatch(/^VERDICT PASS /);
    expect(gate.verdict(bad).split('\n')).toHaveLength(1);
    expect(gate.verdict(bad)).toContain('390 no sideways scroll');
    expect(gate.judge(vp, { ...ok, titleOnScreen: false })[2]?.ok).toBe(false);
    expect(gate.judge(vp, { ...ok, overflowEls: [{ sel: 'div.wide' }] })[0]?.detail).toContain('div.wide');
  });
  it('uses the three sizes of the brief', () => {
    expect((REPORT_TOOLS.gate.viewports as readonly { name: string }[]).map((v) => v.name)).toEqual(['3840x2160', '1440', '390']);
  });
  it('draws each size in an iframe of that width and waits for load, fonts and two frames', () => {
    const page = gate.harness('<p>x</p>', { name: '390', width: 390, height: 844 });
    expect(page).toContain('width:390px');
    expect(page).toContain('min-width:390px');
    expect(page).toContain('src="drive.js"');
    expect(page).not.toContain('srcdoc="');
    const drive = gate.driveScript({ name: '390', width: 390, height: 844 });
    expect(drive).toContain("fetch('report.html')");
    expect(drive).toContain('fonts.ready');
    expect(drive).toContain('requestAnimationFrame');
    expect(drive).toContain('about:srcdoc');
    expect(drive).toContain('ready:false');
    expect(drive).toContain('__gateErrs');
    expect(drive).toContain('console.error');
  });
  it('retries a measurement once only when the page reports not-ready', () => {
    const notReady = '<pre id="result">{"ready":false}</pre>';
    const ready = '<pre id="result">{"ready":true,"width":390,"scrollWidth":390,"overflowPage":false,"overflowEls":[],"clipped":[],"firstScreenChars":600,"titleOnScreen":true}</pre>';
    expect(gate.isNotReady(gate.parseDump(notReady))).toBe(true);
    expect(gate.isNotReady(gate.parseDump('<pre id="result"></pre>'))).toBe(true);
    expect(gate.isNotReady(gate.parseDump(ready))).toBe(false);
    const calls: string[] = [];
    const recovered = gate.takeMeasurement(() => {
      calls.push('read');
      return gate.parseDump(calls.length === 1 ? notReady : ready);
    });
    expect(calls).toEqual(['read', 'read']);
    expect(recovered.ready).toBe(true);
    let reads = 0;
    const failed = gate.takeMeasurement(() => {
      reads += 1;
      return gate.parseDump(ready.replace('"overflowPage":false', '"overflowPage":true'));
    });
    expect(reads).toBe(1);
    expect(failed.overflowPage).toBe(true);
    expect(gate.isNotReady(gate.takeMeasurement(() => gate.parseDump(notReady)))).toBe(true);
    expect(() => gate.parseDump('<pre id="result">{"error":"boom"}</pre>')).toThrow(/boom/);
    expect(() => gate.takeMeasurement(() => { throw new Error('chrome died'); })).toThrow(/chrome died/);
  });
});

describe.skipIf(!hasChrome)('IDX-508: delivery gate in headless Chrome', () => {
  const failing = (rows: Row[]) => rows.filter((r) => !r.ok).map((r) => r.name);
  it('passes a built example at all three sizes', () => {
    expect(failing(gate.runGate(good))).toEqual([]);
  }, 120_000);
  it('fails sideways overflow, clipped text and an empty first screen', () => {
    const wide = good.replace('</main>', '<div style="width:1200px;background:#f00">wide</div></main>');
    const clipped = good.replace('</main>', '<p style="width:60px;overflow:hidden;white-space:nowrap">a very long line of text that is cut off here</p></main>');
    const empty = good.replace(/<header class="top">[\s\S]*?<\/header>/, '').replace(/<div class="tldr">[\s\S]*?<\/div>\s*<div class="tiles">[\s\S]*?<\/div><\/section>/, '</section>').replace(/<h2 id="summary-h">Summary<\/h2>/, '');
    expect(failing(gate.runGate(wide))).toContain('390 no sideways scroll');
    expect(failing(gate.runGate(clipped))).toContain('1440 no clipped text');
    expect(failing(gate.runGate(empty))).toContain('1440 first screen has content');
  }, 360_000);
});

describe('IDX-508: report catalogue', () => {
  const mk = (title: string, time: string, changed = '') =>
    kit.buildChecked({ ...example('weekly-usage.json'), title, generatedAt: time, changed: changed || undefined });
  const dir = mkdtempSync(join(tmpdir(), 'report-cat-'));
  writeFileSync(join(dir, 'old.html'), mk('Old report', '2026-10-01T08:00:00Z', 'Added the cost table'));
  writeFileSync(join(dir, 'new.html'), mk('New <report> & co', '2026-10-20T08:00:00Z'));
  writeFileSync(join(dir, 'mid.html'), mk('Middle report', '2026-10-10T08:00:00Z', 'Fixed "totals"'));
  writeFileSync(join(dir, 'notes.txt'), 'not a report');
  const count = cat.writeIndex(dir);
  const index = readFileSync(join(dir, 'index.html'), 'utf8');

  it('lists every report newest first with time, title, what changed and a link', () => {
    expect(count).toBe(3);
    const order = [...index.matchAll(/<a href="([^"]+)">/g)].map((m) => m[1]);
    expect(order).toEqual(['new.html', 'mid.html', 'old.html']);
    expect(index).toContain('2026-10-20 08:00 UTC');
    expect(index).toContain('Added the cost table');
    expect(index).toContain('Fixed &quot;totals&quot;');
  });
  it('falls back to the first TL;DR line when no change is stated, and escapes titles', () => {
    expect(index).toContain('Agent time grew for the third week');
    expect(index).toContain('New &lt;report&gt; &amp; co');
    expect(index).not.toContain('<report>');
  });
  it('labels only the newest LATEST, and never lists itself', () => {
    expect((index.match(/LATEST/g) ?? []).length).toBe(1);
    expect(index.indexOf('LATEST')).toBeLessThan(index.indexOf('Middle report'));
    expect(index).not.toContain('href="index.html"');
  });
  it('has no script, refresh, storage or outside load', () => {
    expect(index).not.toMatch(/<script|http-equiv|refresh|localStorage|sessionStorage|https?:|<img|<link/i);
    expect(index).toMatch(/^<!doctype html>/);
  });
  it('same folder, same bytes; an empty folder says so', () => {
    cat.writeIndex(dir);
    expect(readFileSync(join(dir, 'index.html'), 'utf8')).toBe(index);
    expect(cat.renderIndex([])).toContain('No reports in this folder yet.');
  });
  it('a checkpoint is a frozen byte-for-byte copy under a time stamp, never overwritten, and the newest by its stamp', () => {
    const name = cat.checkpoint(dir, join(dir, 'old.html'), '2026-11-01T10:00:00Z');
    expect(name).toBe('20261101-100000-old.html');
    expect(readFileSync(join(dir, name), 'utf8')).toBe(readFileSync(join(dir, 'old.html'), 'utf8'));
    expect(() => cat.checkpoint(dir, join(dir, 'old.html'), '2026-11-01T10:00:00Z')).toThrow(/never overwritten/);
    expect(() => cat.checkpoint(dir, join(dir, 'old.html'), 'soon')).toThrow(/ISO/);
    cat.writeIndex(dir);
    const html = readFileSync(join(dir, 'index.html'), 'utf8');
    expect([...html.matchAll(/<a href="([^"]+)">/g)][0]?.[1]).toBe(name);
    rmSync(dir, { recursive: true, force: true });
  });
  it('uses the file time only as a last resort and says so', () => {
    const r = cat.readReport('plain.html', '<title>Plain</title>', Date.UTC(2026, 0, 2));
    expect(r.t).toBe(Date.UTC(2026, 0, 2));
    expect(cat.renderIndex([r])).toContain('(file time)');
    expect(cat.renderIndex([r])).toContain('Not stated');
  });
});

describe('IDX-508: publish to Confluence helper', () => {
  const fileHtml = good;
  const creds = { site: 'https://team.atlassian.net', email: 'me@example.com', token: 'SECRET-TOKEN-123' };
  it('reads the summary from a built report', () => {
    const s = pub.summaryOf(fileHtml);
    expect(s.title).toBe('Weekly usage review');
    expect(s.tldr).toHaveLength(3);
    expect(s.kpis[0]).toMatchObject({ label: 'Chats finished', value: '128' });
    expect(() => pub.summaryOf('<title>x</title>')).toThrow(/report kit/);
  });
  it('is a dry run by default: prints the section, calls nothing, and has no token', async () => {
    const fetchImpl = () => { throw new Error('network must not be touched'); };
    const out = await pub.publish({ html: fileHtml, fileName: 'w.html', pageId: '123', fetchImpl });
    expect(out.sent).toBe(false);
    const text = out.lines.join('\n');
    expect(text).toContain('DRY RUN');
    expect(text).toContain('<h2>Report summary: Weekly usage review');
    expect(text).not.toMatch(/Authorization: |Basic /);
  });
  it('with send: reads the page, appends at the end with the next version, and never leaks the token', async () => {
    const calls: { url: string; init?: { method?: string; headers?: Record<string, string>; body?: string } | undefined }[] = [];
    const fetchImpl = async (url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }) => {
      calls.push({ url, init });
      if (!init?.method) return { ok: true, status: 200, json: async () => ({ type: 'page', title: 'Page', version: { number: 4 }, body: { storage: { value: '<p>old</p>' } } }) };
      return { ok: true, status: 200, json: async () => ({}) };
    };
    const out = await pub.publish({ html: fileHtml, fileName: 'w.html', pageId: '123', send: true, creds, fetchImpl });
    expect(out.sent).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[1]?.init?.method).toBe('PUT');
    const body = JSON.parse(calls[1]?.init?.body ?? '{}');
    expect(body.version.number).toBe(5);
    expect(body.body.storage.value.startsWith('<p>old</p><h2>')).toBe(true);
    expect(calls.every((c) => !c.url.includes(creds.token))).toBe(true);
    expect(out.lines.join('\n')).not.toContain(creds.token);
  });
  it('refuses a duplicate, a bad page id, and hides the token in errors', async () => {
    const dupe = async () => ({ ok: true, status: 200, json: async () => ({ title: 'P', version: { number: 1 }, body: { storage: { value: '<h2>Report summary: Weekly usage review (2026-10-26T09:00:00Z)</h2>' } } }) });
    await expect(pub.publish({ html: fileHtml, fileName: 'w.html', pageId: '1', send: true, creds, fetchImpl: dupe })).rejects.toThrow(/already on the page/);
    await expect(pub.publish({ html: fileHtml, fileName: 'w.html', pageId: 'abc' })).rejects.toThrow(/page id/);
    const leaky = async () => { throw new Error(`boom ${creds.token}`); };
    const err = await pub.publish({ html: fileHtml, fileName: 'w.html', pageId: '1', send: true, creds, fetchImpl: leaky }).catch((e: Error) => e.message);
    expect(err).not.toContain(creds.token);
    expect(err).toContain('[hidden]');
  });
  it('reads the token file as JSON or as a bare token, and needs a site and an email', () => {
    const dir = mkdtempSync(join(tmpdir(), 'report-tok-'));
    const f = join(dir, 'tok');
    writeFileSync(f, JSON.stringify(creds));
    expect(pub.readCredentials({}, {}, f)).toEqual(creds);
    writeFileSync(f, 'BARE\n');
    expect(() => pub.readCredentials({}, {}, f)).toThrow(/site/);
    expect(pub.readCredentials({}, { site: 'https://a.atlassian.net/', email: 'x@y.z' }, f)).toEqual({ site: 'https://a.atlassian.net', email: 'x@y.z', token: 'BARE' });
    expect(() => pub.readCredentials({}, { site: 'http://a.atlassian.net', email: 'x' }, f)).toThrow(/https/);
    expect(() => pub.readCredentials({}, {}, join(dir, 'missing'))).toThrow(/no token file/);
    rmSync(dir, { recursive: true, force: true });
  });
  it('is never run by anything else: no package script, test or source file names it', () => {
    const root = new URL('../../../', import.meta.url);
    expect(readFileSync(new URL('package.json', root), 'utf8')).not.toContain('publish-confluence');
    const hits: string[] = [];
    const walk = (d: URL) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        if (['node_modules', 'dist', '.git'].includes(e.name)) continue;
        const u = new URL(e.name + (e.isDirectory() ? '/' : ''), d);
        if (e.isDirectory()) walk(u);
        else if (/\.(ts|tsx|mjs|cjs|js|json|yml)$/.test(e.name) && readFileSync(u, 'utf8').includes('publish-confluence')) hits.push(u.pathname.replace(root.pathname, ''));
      }
    };
    for (const d of ['apps/', 'packages/', 'scripts/', '.github/']) if (existsSync(new URL(d, root))) walk(new URL(d, root));
    expect(hits.sort()).toEqual(['packages/protocol/test/report-tools.test.ts', 'scripts/report-kit/publish-confluence.mjs']);
  });
});

describe('IDX-508: the scripts run from the command line', () => {
  it('publish dry run exits 0 and prints no token; the gate usage line exits 2', () => {
    const dir = mkdtempSync(join(tmpdir(), 'report-cli-'));
    writeFileSync(join(dir, 'r.html'), good);
    const run = (s: string, args: string[]) => execFileSync(process.execPath, [new URL(s, base).pathname, ...args], { stdio: 'pipe' }).toString();
    expect(run('publish-confluence.mjs', [join(dir, 'r.html'), '42'])).toContain('DRY RUN');
    expect(() => run('gate.mjs', [])).toThrow();
    rmSync(dir, { recursive: true, force: true });
  });
});
