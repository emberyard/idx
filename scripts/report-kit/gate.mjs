#!/usr/bin/env node
// IDX-508: delivery gate for a finished report. `node scripts/report-kit/gate.mjs <report.html> [--shots <dir>] [--chrome <path>]`.
// Draws the report in a headless Chrome at 3840x2160, 1440 and 390 wide (390 is an iframe inside a wider window: headless Chrome
// has a 500 px minimum width) and fails on: sideways overflow, clipped text, an empty first screen, a missing Sources / Unknowns
// section, a script that fails `node --check`. Prints one PASS / FAIL table; exit 0 only when every row passes.
// No dependency: Chrome is driven by its command line (`--dump-dom` prints a result the harness page wrote into itself).
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Mirror of REPORT_TOOLS.gate in packages/protocol/src/config.ts (a test keeps them equal). */
export const GATE = {
  viewports: [
    { name: '3840x2160', width: 3840, height: 2160 },
    { name: '1440', width: 1440, height: 900 },
    { name: '390', width: 390, height: 844 },
  ],
  minFirstScreenChars: 80,
  tolerancePx: 1,
  sourcesTitle: /\bsources?\b/i,
  unknownsTitle: /\bunknowns?\b|\bnot (?:measured|reported|known)\b/i,
  chromeBudgetMs: 3000,
  chromeTimeoutMs: 60000,
};

const CHROME_PATHS = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
  '/opt/pw-browsers/chromium/chrome-linux/chrome',
];

export function findChrome(explicit) {
  const c = explicit || process.env.CHROME_BIN || CHROME_PATHS.find((p) => existsSync(p));
  return c && existsSync(c) ? c : null;
}

const decode = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

/** Checks that need no browser. Returns [{ name, ok, detail }]. */
export function staticChecks(html) {
  const rows = [];
  const titles = [...html.matchAll(/<h2[^>]*>([\s\S]*?)<\/h2>/g)].map((m) => decode(m[1].replace(/<[^>]*>/g, '')).trim());
  const find = (re) => titles.find((t) => re.test(t));
  const src = find(GATE.sourcesTitle);
  const unk = find(GATE.unknownsTitle);
  rows.push({ name: 'sources section', ok: !!src, detail: src ? `"${src}"` : 'no section title mentions sources' });
  rows.push({ name: 'unknowns section', ok: !!unk, detail: unk ? `"${unk}"` : 'no section title mentions unknowns or "not reported"' });
  rows.push(scriptCheck(html));
  return rows;
}

/** Runs `node --check` on every inline script (files are written to a temp folder; the check never runs them). */
function scriptCheck(html) {
  const scripts = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]).filter((s) => s.trim());
  if (!scripts.length) return { name: 'script syntax (node --check)', ok: false, detail: 'the report has no script (theme switch and sorting need it)' };
  const dir = mkdtempSync(join(tmpdir(), 'report-gate-'));
  try {
    for (let i = 0; i < scripts.length; i++) {
      const file = join(dir, `s${i}.js`);
      writeFileSync(file, scripts[i]);
      try { execFileSync(process.execPath, ['--check', file], { stdio: 'pipe' }); } catch (e) {
        const msg = String(e.stderr || e.message).split('\n').find((l) => /Error/.test(l)) || 'syntax error';
        return { name: 'script syntax (node --check)', ok: false, detail: `script ${i + 1}: ${msg.trim()}` };
      }
    }
    return { name: 'script syntax (node --check)', ok: true, detail: `${scripts.length} script(s)` };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** Turns what the page measured at one size into check rows. Pure. */
export function judge(vp, m) {
  const rows = [];
  const tag = (n) => `${vp.name} ${n}`;
  const names = (list) => list.slice(0, 3).map((x) => x.sel).join(', ') + (list.length > 3 ? ` +${list.length - 3} more` : '');
  rows.push({ name: tag('no sideways scroll'), ok: !m.overflowPage && !m.overflowEls.length, detail: m.overflowPage ? `page is ${m.scrollWidth}px wide in ${m.width}px` : m.overflowEls.length ? `sticks out: ${names(m.overflowEls)}` : 'fits' });
  rows.push({ name: tag('no clipped text'), ok: !m.clipped.length, detail: m.clipped.length ? names(m.clipped) : 'none' });
  const empty = !m.titleOnScreen || m.firstScreenChars < GATE.minFirstScreenChars;
  rows.push({ name: tag('first screen has content'), ok: !empty, detail: `${m.firstScreenChars} characters${m.titleOnScreen ? '' : ', title not on screen'}` });
  return rows;
}

/** The page Chrome opens: the report inside an iframe of the exact width, plus the measuring script. */
export function harness(html, vp) {
  const srcdoc = html.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  const pageWidth = Math.max(vp.width, 600);
  return `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:#888}iframe{display:block;border:0;width:${vp.width}px;height:${vp.height}px}pre{display:none}</style></head><body>
<iframe id="f" srcdoc="${srcdoc}"></iframe><pre id="result"></pre>
<script>
var TOL=${GATE.tolerancePx};
function sel(e){var s=e.tagName.toLowerCase();if(e.id)s+='#'+e.id;else if(e.className&&typeof e.className==='string')s+='.'+e.className.trim().split(/\\s+/)[0];return s}
function measure(){
  var d=document.getElementById('f').contentDocument,w=d.defaultView,root=d.documentElement,W=${vp.width},H=${vp.height};
  var out={width:W,scrollWidth:root.scrollWidth,overflowPage:root.scrollWidth>W+TOL,overflowEls:[],clipped:[],firstScreenChars:0,titleOnScreen:false};
  function scrolls(e){for(var p=e.parentElement;p&&p!==d.body;p=p.parentElement){var o=w.getComputedStyle(p).overflowX;if(o==='auto'||o==='scroll'||o==='hidden')return true}return false}
  var all=d.body.querySelectorAll('*');
  for(var i=0;i<all.length;i++){var e=all[i],cs=w.getComputedStyle(e);if(cs.display==='none'||cs.visibility==='hidden')continue;
    var r=e.getBoundingClientRect();
    if(r.width&&r.right>W+TOL&&!scrolls(e)&&!e.closest('svg'))out.overflowEls.push({sel:sel(e)});
    if(e.closest('svg'))continue;
    var hasText=false;for(var c=e.firstChild;c;c=c.nextSibling)if(c.nodeType===3&&c.nodeValue.trim()){hasText=true;break}
    if(!hasText)continue;
    var clip=cs.overflowX==='hidden'||cs.overflowX==='clip'||cs.textOverflow==='ellipsis';
    if(clip&&e.scrollWidth>e.clientWidth+TOL)out.clipped.push({sel:sel(e)});
    var clipY=cs.overflowY==='hidden'||cs.overflowY==='clip';
    if(clipY&&e.scrollHeight>e.clientHeight+TOL)out.clipped.push({sel:sel(e)});
  }
  var h1=d.querySelector('h1');if(h1){var hr=h1.getBoundingClientRect();out.titleOnScreen=hr.bottom>0&&hr.top<H&&hr.width>0}
  var walker=d.createTreeWalker(d.body,NodeFilter.SHOW_TEXT),n,chars=0;
  while((n=walker.nextNode())){var t=n.nodeValue.trim();if(!t)continue;var p=n.parentElement;if(!p||p.closest('script,style,svg,details:not([open])'))continue;var cs2=w.getComputedStyle(p);if(cs2.display==='none'||cs2.visibility==='hidden')continue;
    var rg=d.createRange();rg.selectNodeContents(n);var rr=rg.getBoundingClientRect();if(rr.width&&rr.bottom>0&&rr.top<H&&rr.left<W&&rr.right>0)chars+=t.length}
  out.firstScreenChars=chars;return out}
var f=document.getElementById('f');
function done(){try{document.getElementById('result').textContent=JSON.stringify(measure())}catch(e){document.getElementById('result').textContent=JSON.stringify({error:String(e)})}}
if(f.contentDocument&&f.contentDocument.readyState==='complete')setTimeout(done,50);else f.addEventListener('load',function(){setTimeout(done,50)});
</script></body></html>`;
}

const CHROME_FLAGS = ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', '--no-first-run', '--disable-extensions'];

function run(chrome, args) {
  return execFileSync(chrome, [...CHROME_FLAGS, ...args], { stdio: ['ignore', 'pipe', 'pipe'], timeout: GATE.chromeTimeoutMs, maxBuffer: 64 * 1024 * 1024 }).toString();
}

/** Measures the report at one size. Returns the page's numbers or throws. */
export function measureAt(chrome, html, vp, workDir, shotPath) {
  const file = join(workDir, `harness-${vp.name}.html`);
  writeFileSync(file, harness(html, vp));
  const url = pathToFileURL(file).href;
  const win = `--window-size=${Math.max(vp.width, 600)},${vp.height + 200}`;
  const dom = run(chrome, [win, `--virtual-time-budget=${GATE.chromeBudgetMs}`, '--dump-dom', url]);
  const m = dom.match(/<pre id="result">([\s\S]*?)<\/pre>/);
  if (!m || !m[1].trim()) throw new Error('the page did not report (script blocked or Chrome stopped early)');
  const data = JSON.parse(decode(m[1]));
  if (data.error) throw new Error(data.error);
  if (shotPath) run(chrome, [win, `--virtual-time-budget=${GATE.chromeBudgetMs}`, `--screenshot=${shotPath}`, url]);
  return data;
}

/** Whole gate for one HTML string. Returns rows. */
export function runGate(html, opts = {}) {
  const rows = [...staticChecks(html)];
  const chrome = findChrome(opts.chrome);
  if (!chrome) {
    rows.push({ name: 'headless Chrome', ok: false, detail: 'not found: set CHROME_BIN or pass --chrome <path>' });
    return rows;
  }
  const work = mkdtempSync(join(tmpdir(), 'report-gate-'));
  try {
    if (opts.shots) mkdirSync(opts.shots, { recursive: true });
    for (const vp of GATE.viewports) {
      try {
        const m = measureAt(chrome, html, vp, work, opts.shots ? join(opts.shots, `${opts.shotName || 'report'}-${vp.name}.png`) : null);
        rows.push(...judge(vp, m));
      } catch (e) {
        rows.push({ name: `${vp.name} drawn`, ok: false, detail: String(e.message).split('\n')[0] });
      }
    }
  } finally { rmSync(work, { recursive: true, force: true }); }
  return rows;
}

export function table(rows) {
  const w = Math.max(...rows.map((r) => r.name.length));
  return rows.map((r) => `${r.ok ? 'PASS' : 'FAIL'}  ${r.name.padEnd(w)}  ${r.detail}`).join('\n');
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const args = process.argv.slice(2);
  const take = (flag) => { const i = args.indexOf(flag); if (i < 0) return undefined; const v = args[i + 1]; args.splice(i, 2); return v; };
  const shots = take('--shots');
  const chrome = take('--chrome');
  const file = args[0];
  if (!file) { console.error('usage: node scripts/report-kit/gate.mjs <report.html> [--shots <dir>] [--chrome <path>]'); process.exit(2); }
  const rows = runGate(readFileSync(file, 'utf8'), { shots, chrome, shotName: file.replace(/^.*\//, '').replace(/\.html$/i, '') });
  console.log(table(rows));
  const bad = rows.filter((r) => !r.ok).length;
  console.log(bad ? `\n${bad} of ${rows.length} checks FAILED` : `\nall ${rows.length} checks passed`);
  process.exit(bad ? 1 : 0);
}
