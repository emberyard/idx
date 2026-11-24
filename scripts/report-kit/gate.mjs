#!/usr/bin/env node
// IDX-508: delivery gate for a finished report. `node scripts/report-kit/gate.mjs <report.html> [--shots <dir>] [--chrome <path>]`.
// Draws the report in a headless Chrome at 3840x2160, 1440 and 390 wide (390 is an iframe inside a wider window: headless Chrome
// has a 500 px minimum width). The page waits for load, fonts and two frames, then writes its numbers; a `ready: false` result
// is measured once more, and a real failure is not. Every launch gets its own --user-data-dir. Fails on: sideways overflow,
// clipped text, an empty first screen, an empty main area, console errors, a missing Sources / Unknowns section,
// a script that fails `node --check`. Prints a PASS / FAIL table and one verdict line; exit 0 only when every row passes.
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
  chromeBudgetMs: 8000,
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
  rows.push({ name: tag('main area has content'), ok: m.emptyMain !== true, detail: m.emptyMain ? 'main is missing or empty' : 'has content' });
  const errs = Array.isArray(m.consoleErrors) ? m.consoleErrors : [];
  rows.push({ name: tag('no console errors'), ok: errs.length === 0, detail: errs.length ? String(errs[0]) : 'none' });
  return rows;
}

/** One line a person or a script can read. PASS only when every row passed. */
export function verdict(rows) {
  const bad = rows.filter((r) => !r.ok);
  if (!bad.length) return `VERDICT PASS (${rows.length} checks)`;
  return `VERDICT FAIL ${bad.map((r) => r.name).join('; ')}`;
}

/** The page Chrome opens. The report is a sibling file `report.html` (inlining it makes headless Chrome dump
 *  before timers run). The iframe is the exact width; the window stays at least 600 px (headless floor is 500). */
export function harness(_html, vp) {
  const pageWidth = Math.max(vp.width, 600);
  return `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;width:${pageWidth}px}iframe{display:block;border:0;width:${vp.width}px;height:${vp.height}px;min-width:${vp.width}px}</style>
<iframe id="f"></iframe><pre id="result"></pre>
<script src="drive.js"></script>`;
}

/** Measuring script, a sibling of the harness so the HTML stays small enough for headless virtual time. */
export function driveScript(vp) {
  return `var TOL=${GATE.tolerancePx},W=${vp.width},H=${vp.height};
function sel(e){var s=e.tagName.toLowerCase();if(e.id)s+='#'+e.id;else if(e.className&&typeof e.className==='string')s+='.'+e.className.trim().split(/\\s+/)[0];return s}
function measure(){
  var d=document.getElementById('f').contentDocument,w=d.defaultView,root=d.documentElement;
  var main=d.querySelector('main');
  var out={ready:true,width:W,scrollWidth:root.scrollWidth,overflowPage:root.scrollWidth>W+TOL,overflowEls:[],clipped:[],firstScreenChars:0,titleOnScreen:false,emptyMain:!main||!(main.innerText||'').trim(),consoleErrors:(w.__gateErrs||[]).slice(0,8)};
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
function finish(obj){document.getElementById('result').textContent=JSON.stringify(obj)}
var f=document.getElementById('f');
function arm(html){var hook='<script>window.__gateErrs=[];window.addEventListener("error",function(e){window.__gateErrs.push(String(e.message||"error"))});var oe=console.error;console.error=function(){try{window.__gateErrs.push(Array.prototype.slice.call(arguments).join(" "))}catch(x){}return oe.apply(console,arguments)};<\/script>';if(/<head[^>]*>/i.test(html))return html.replace(/<head[^>]*>/i,function(m){return m+hook});return hook+html}
fetch('report.html').then(function(r){if(!r.ok)throw new Error('report');return r.text()}).then(function(html){html=arm(html);
  f.addEventListener('load', function(){setTimeout(function(){
    var d=f.contentDocument, fw=f.getBoundingClientRect().width;
    if(!d||d.URL!=='about:srcdoc'||!d.body||!d.body.children.length||!fw||Math.abs(fw-W)>TOL){finish({ready:false});return}
    var ran=false;
    function go(){if(ran)return; ran=true; try{finish(measure())}catch(e){finish({error:String(e)})}}
    function afterFonts(){
      requestAnimationFrame(function(){requestAnimationFrame(go)});
      setTimeout(go, 50);
    }
    var p1=d.fonts&&d.fonts.ready?d.fonts.ready:Promise.resolve();
    var p2=document.fonts&&document.fonts.ready?document.fonts.ready:Promise.resolve();
    Promise.all([p1, p2]).then(afterFonts, afterFonts);
    setTimeout(afterFonts, 50);
  },0)});
  f.srcdoc=html;
}).catch(function(){finish({ready:false})});
`;
}

const CHROME_FLAGS = ['--headless=new', '--use-mock-keychain', '--password-store=basic', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', '--no-first-run', '--disable-extensions', '--allow-file-access-from-files'];

function run(chrome, args, workDir) {
  const profile = mkdtempSync(join(workDir, 'chrome-profile-'));
  return execFileSync(chrome, [...CHROME_FLAGS, `--user-data-dir=${profile}`, ...args], { stdio: ['ignore', 'pipe', 'pipe'], timeout: GATE.chromeTimeoutMs, maxBuffer: 64 * 1024 * 1024 }).toString();
}

/** True only when the page itself says layout was not ready. A finished measurement is never this. */
export function isNotReady(data) {
  return !!data && data.ready === false && data.error == null;
}

/** Reads the JSON the harness wrote. Throws when the page wrote nothing or wrote an error. Does not retry. */
export function parseDump(dom) {
  const m = String(dom).match(/<pre id="result">([\s\S]*?)<\/pre>/);
  // An empty result means Chrome dumped the page before the harness wrote. That is not-ready, not a failed check.
  if (!m || !m[1].trim()) return { ready: false };
  const data = JSON.parse(decode(m[1]));
  if (data.error) throw new Error(data.error);
  return data;
}

/** Calls read once more only when the first result is not-ready. A throw or a real measurement is never repeated. */
export function takeMeasurement(read) {
  const first = read();
  if (!isNotReady(first)) return first;
  return read();
}

/** Measures the report at one size. Returns the page's numbers or throws. */
export function measureAt(chrome, html, vp, workDir, shotPath) {
  writeFileSync(join(workDir, 'report.html'), html);
  writeFileSync(join(workDir, 'drive.js'), driveScript(vp));
  const file = join(workDir, `harness-${vp.name}.html`);
  writeFileSync(file, harness(html, vp));
  const url = pathToFileURL(file).href;
  const win = `--window-size=${Math.max(vp.width, 600)},${vp.height + 200}`;
  const flags = [win, `--virtual-time-budget=${GATE.chromeBudgetMs}`];
  const data = takeMeasurement(() => parseDump(run(chrome, [...flags, '--dump-dom', url], workDir)));
  if (isNotReady(data)) throw new Error('the page was not ready');
  if (shotPath) run(chrome, [...flags, `--screenshot=${shotPath}`, url], workDir);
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
  const baseName = file.replace(/^.*\//, '').replace(/\.html$/i, '');
  const shotDir = shots === undefined ? join(file.replace(/[^/]+$/, ''), `${baseName}-shots`) : shots;
  const rows = runGate(readFileSync(file, 'utf8'), { shots: shotDir || undefined, chrome, shotName: baseName });
  console.log(table(rows));
  console.log(verdict(rows));
  process.exit(rows.some((r) => !r.ok) ? 1 : 0);
}
