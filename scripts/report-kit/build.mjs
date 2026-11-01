#!/usr/bin/env node
// IDX-508: IDX report kit. `node scripts/report-kit/build.mjs <spec.json> [out.html]` writes ONE self-contained HTML report:
// sticky section nav, TL;DR + KPI tiles first, inline SVG charts, sortable tables with source + confidence tags,
// Light / Balanced / Dark switcher (Balanced by default), phone width, prefers-reduced-motion. No network, no dependency.
// Same spec -> same bytes (no clock is read). Spec shape: docs/DEVELOPING.md "Report kit".
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateHtml, externalReferences } from './validate.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));

/** Words and limits of the report page itself (it is a standalone file, so it cannot read the app's config tables). */
export const REPORT_KIT = {
  themes: [['light', 'Light'], ['balanced', 'Balanced'], ['dark', 'Dark']],
  defaultTheme: 'balanced',
  confidence: ['high', 'medium', 'low'],
  trends: { up: '▲ up', down: '▼ down', flat: '■ flat' },
  copy: {
    summary: 'Summary', tldr: 'TL;DR', sections: 'Sections', theme: 'Theme', source: 'Source', confidence: 'confidence',
    sortBy: 'Sort by', chartData: 'Chart data',
  },
  limits: { kpis: 8, series: 3, chartPoints: 60, barLabelChars: 30 },
};

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'section';
const clip = (s) => (s.length > REPORT_KIT.limits.barLabelChars ? s.slice(0, REPORT_KIT.limits.barLabelChars - 1) + '\u2026' : s);
const num = (n) => (Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100));

function fail(path, msg) { throw new Error(`report spec: ${path}: ${msg}`); }
const str = (v, path) => { if (typeof v !== 'string' || !v.trim()) fail(path, 'needs a non-empty string'); return v; };
const arr = (v, path, min = 0) => { if (!Array.isArray(v) || v.length < min) fail(path, `needs a list of at least ${min}`); return v; };

/** Checks the spec and returns it. Throws a message that names the path. A URL anywhere in the text is refused: the file loads nothing. */
export function validateSpec(spec) {
  if (!spec || typeof spec !== 'object') fail('spec', 'must be an object');
  str(spec.title, 'title');
  for (const k of ['generatedAt', 'changed']) if (spec[k] !== undefined) str(spec[k], k);
  if (spec.generatedAt && Number.isNaN(Date.parse(spec.generatedAt))) fail('generatedAt', 'needs an ISO date and time, like 2026-11-01T10:00:00Z');
  arr(spec.tldr, 'tldr', 1).forEach((t, i) => str(t, `tldr[${i}]`));
  const kpis = arr(spec.kpis, 'kpis', 1);
  if (kpis.length > REPORT_KIT.limits.kpis) fail('kpis', `at most ${REPORT_KIT.limits.kpis}`);
  kpis.forEach((k, i) => { str(k.label, `kpis[${i}].label`); if (k.value === undefined || k.value === '') fail(`kpis[${i}].value`, 'required'); if (k.trend && !REPORT_KIT.trends[k.trend]) fail(`kpis[${i}].trend`, 'up, down or flat'); });
  arr(spec.sections, 'sections', 1).forEach((s, i) => {
    str(s.title, `sections[${i}].title`);
    arr(s.blocks, `sections[${i}].blocks`, 1).forEach((b, j) => {
      const p = `sections[${i}].blocks[${j}]`;
      if (b.type === 'text') str(b.body, `${p}.body`);
      else if (b.type === 'list') arr(b.items, `${p}.items`, 1).forEach((t, n) => str(t, `${p}.items[${n}]`));
      else if (b.type === 'callout') str(b.body, `${p}.body`);
      else if (b.type === 'table' || b.type === 'chart') {
        str(b.title, `${p}.title`);
        str(b.source, `${p}.source`);
        if (!REPORT_KIT.confidence.includes(b.confidence)) fail(`${p}.confidence`, 'high, medium or low');
        if (b.type === 'table') {
          arr(b.columns, `${p}.columns`, 1).forEach((c, n) => { str(c.key, `${p}.columns[${n}].key`); str(c.label, `${p}.columns[${n}].label`); });
          arr(b.rows, `${p}.rows`, 1);
        } else validateChart(b, p);
      } else fail(`${p}.type`, 'text, list, callout, table or chart');
    });
  });
  const urls = JSON.stringify(spec).match(/[a-z][a-z0-9+.-]*:\/\/|(?:^|[^:])\/\/[a-z]/i);
  if (urls) fail('spec', 'contains a URL; the report loads nothing, so write the name of the source instead');
  return spec;
}

function validateChart(b, p) {
  if (b.kind === 'bar') {
    arr(b.points, `${p}.points`, 1).forEach((pt, n) => { str(pt.label, `${p}.points[${n}].label`); if (typeof pt.value !== 'number' || pt.value < 0) fail(`${p}.points[${n}].value`, 'needs a number of 0 or more'); });
  } else if (b.kind === 'line') {
    arr(b.labels, `${p}.labels`, 2);
    if (b.labels.length > REPORT_KIT.limits.chartPoints) fail(`${p}.labels`, `at most ${REPORT_KIT.limits.chartPoints}`);
    const series = arr(b.series, `${p}.series`, 1);
    if (series.length > REPORT_KIT.limits.series) fail(`${p}.series`, `at most ${REPORT_KIT.limits.series}`);
    series.forEach((s, n) => {
      str(s.name, `${p}.series[${n}].name`);
      if (!Array.isArray(s.values) || s.values.length !== b.labels.length || s.values.some((v) => typeof v !== 'number')) fail(`${p}.series[${n}].values`, 'one number per label');
    });
  } else fail(`${p}.kind`, 'bar or line');
}

function tags(b) {
  return `<p class="tags"><span class="tag">${REPORT_KIT.copy.source}: ${esc(b.source)}</span><span class="tag conf-${b.confidence}">${esc(b.confidence)} ${REPORT_KIT.copy.confidence}</span></p>`;
}

function table(b, id) {
  const head = b.columns.map((c, i) => {
    const t = c.type === 'number' ? 'number' : 'text';
    return `<th scope="col" data-type="${t}"${t === 'number' ? ' class="num"' : ''}><button type="button" class="sort" aria-label="${REPORT_KIT.copy.sortBy} ${esc(c.label)}">${esc(c.label)}</button></th>`;
  }).join('');
  const rows = b.rows.map((r) => `<tr>${b.columns.map((c) => {
    const v = r[c.key];
    const shown = v === undefined || v === null ? '' : v;
    if (c.type === 'number') return `<td class="num" data-v="${typeof v === 'number' ? v : ''}">${esc(typeof v === 'number' ? num(v) : shown)}</td>`;
    return `<td data-v="${esc(shown)}">${esc(shown)}</td>`;
  }).join('')}</tr>`).join('');
  return `<div class="block"><p class="cap" id="${id}">${esc(b.title)}</p>${tags(b)}<div class="tablewrap" role="region" aria-labelledby="${id}" tabindex="0"><table class="sortable"><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div></div>`;
}

function dataTable(head, rows) {
  return `<details><summary>${REPORT_KIT.copy.chartData}</summary><div class="tablewrap"><table><thead><tr>${head.map((h) => `<th scope="col">${esc(h)}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => `<td${i ? ' class="num"' : ''}>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></details>`;
}

function barChart(b, id) {
  const W = 360, rowH = 34, top = 4;
  const max = Math.max(...b.points.map((p) => p.value)) || 1;
  const H = top + b.points.length * rowH;
  const unit = b.unit ? ` ${esc(b.unit)}` : '';
  const body = b.points.map((p, i) => {
    const y = top + i * rowH;
    const w = Math.max(p.value > 0 ? 2 : 0, Math.round((p.value / max) * W));
    return `<text x="0" y="${y + 12}">${esc(clip(p.label))}</text><text x="${W}" y="${y + 12}" text-anchor="end" class="muted">${esc(num(p.value))}${unit}</text><rect class="track" x="0" y="${y + 17}" width="${W}" height="10" rx="3"/><rect class="b0" x="0" y="${y + 17}" width="${w}" height="10" rx="3"/>`;
  }).join('');
  const svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="${id}-t ${id}-d"><title id="${id}-t">${esc(b.title)}</title><desc id="${id}-d">Bar chart. ${esc(b.points.map((p) => `${p.label} ${num(p.value)}${b.unit ? ' ' + b.unit : ''}`).join('; '))}</desc>${body}</svg>`;
  return { svg, legend: '', data: dataTable(['', b.unit || 'Value'], b.points.map((p) => [p.label, num(p.value)])) };
}

function lineChart(b, id) {
  const W = 360, H = 200, L = 36, R = 8, T = 8, B = 26;
  const all = b.series.flatMap((s) => s.values);
  let lo = Math.min(0, ...all), hi = Math.max(...all);
  if (hi === lo) hi = lo + 1;
  const x = (i) => L + (i * (W - L - R)) / (b.labels.length - 1);
  const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const grid = [0, 1, 2, 3].map((n) => {
    const v = lo + ((hi - lo) * n) / 3;
    return `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v).toFixed(1)}" y2="${y(v).toFixed(1)}"/><text class="muted" x="${L - 4}" y="${(y(v) + 4).toFixed(1)}" text-anchor="end">${esc(num(v))}</text>`;
  }).join('');
  const step = Math.ceil(b.labels.length / 6);
  const xl = b.labels.map((l, i) => (i % step === 0 || i === b.labels.length - 1 ? `<text class="muted" x="${x(i).toFixed(1)}" y="${H - 8}" text-anchor="${i === 0 ? 'start' : i === b.labels.length - 1 ? 'end' : 'middle'}">${esc(l)}</text>` : '')).join('');
  const lines = b.series.map((s, n) => `<polyline class="l${n}" points="${s.values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}"/>${b.labels.length <= 14 ? s.values.map((v, i) => `<circle class="p${n}" cx="${x(i).toFixed(1)}" cy="${y(v).toFixed(1)}" r="3"/>`).join('') : ''}`).join('');
  const desc = b.series.map((s) => `${s.name}: ${s.values.map((v, i) => `${b.labels[i]} ${num(v)}`).join(', ')}`).join('. ');
  const svg = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="${id}-t ${id}-d"><title id="${id}-t">${esc(b.title)}</title><desc id="${id}-d">Line chart. ${esc(desc)}</desc>${grid}${xl}${lines}</svg>`;
  const legend = b.series.length > 1 || b.series[0].name ? `<p class="legend">${b.series.map((s, n) => `<span><svg width="28" height="10" viewBox="0 0 28 10" aria-hidden="true"><line class="l${n}" x1="0" x2="28" y1="5" y2="5"/></svg> ${esc(s.name)}</span>`).join('')}</p>` : '';
  const data = dataTable(['', ...b.series.map((s) => s.name)], b.labels.map((l, i) => [l, ...b.series.map((s) => num(s.values[i]))]));
  return { svg, legend, data };
}

function chart(b, id) {
  const c = b.kind === 'bar' ? barChart(b, id) : lineChart(b, id);
  return `<div class="block"><figure><p class="cap">${esc(b.title)}</p>${tags(b)}${c.svg}${c.legend}${c.data}</figure></div>`;
}

function block(b, id) {
  switch (b.type) {
    case 'text': return `<div class="block">${String(b.body).split(/\n\s*\n/).map((p) => `<p>${esc(p.trim())}</p>`).join('')}</div>`;
    case 'list': return `<div class="block"><ul class="items">${b.items.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>`;
    case 'callout': return `<div class="block callout" role="note">${b.title ? `<strong>${esc(b.title)}</strong>` : ''}${esc(b.body)}</div>`;
    case 'table': return table(b, id);
    default: return chart(b, id);
  }
}

const loadText = (name) => readFileSync(join(HERE, name), 'utf8');

/** Spec object -> one HTML string. Pure: same spec, same bytes. */
export function buildReport(spec) {
  validateSpec(spec);
  const used = new Set(['summary']);
  const sections = spec.sections.map((s) => {
    let id = s.id ? slug(s.id) : slug(s.title);
    for (let n = 2; used.has(id); n++) id = `${slug(s.title)}-${n}`;
    used.add(id);
    return { ...s, id };
  });
  const copy = REPORT_KIT.copy;
  const nav = [{ id: 'summary', title: copy.summary }, ...sections].map((s, i) => `<li><a href="#${s.id}"${i === 0 ? ' aria-current="true"' : ''}>${esc(s.title)}</a></li>`).join('');
  const themes = REPORT_KIT.themes.map(([v, label]) => `<label><input type="radio" name="theme" value="${v}"${v === REPORT_KIT.defaultTheme ? ' checked' : ''}><span>${label}</span></label>`).join('');
  const tiles = spec.kpis.map((k) => {
    const cls = k.good === true ? ' good' : k.good === false ? ' bad' : '';
    const delta = k.trend || k.note ? `<div class="d${cls}">${k.trend ? esc(REPORT_KIT.trends[k.trend]) : ''}${k.trend && k.note ? ' · ' : ''}${k.note ? esc(k.note) : ''}</div>` : '';
    return `<div class="tile"><div class="k">${esc(k.label)}</div><div class="v">${esc(k.value)}</div>${delta}</div>`;
  }).join('');
  const body = sections.map((s) => `<section id="${s.id}" aria-labelledby="${s.id}-h"><h2 id="${s.id}-h">${esc(s.title)}</h2>${s.blocks.map((b, j) => block(b, `${s.id}-b${j}`)).join('')}</section>`).join('');
  const themeInit = `(function(){var t="${REPORT_KIT.defaultTheme}";try{var s=localStorage.getItem("idx-report-theme");if(s==="light"||s==="balanced"||s==="dark")t=s}catch(e){}document.documentElement.setAttribute("data-theme",t)})();`;
  return `<!doctype html>
<html lang="${esc(spec.lang || 'en')}" data-theme="${REPORT_KIT.defaultTheme}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(spec.title)}</title>
${spec.generatedAt ? `<meta name="report-time" content="${esc(spec.generatedAt)}">\n` : ''}${spec.changed ? `<meta name="report-changed" content="${esc(spec.changed)}">\n` : ''}<script>${themeInit}</script>
<style>
${loadText('report.css')}</style>
</head>
<body>
<nav class="nav" aria-label="${copy.sections}"><ul>${nav}</ul><div class="theme" role="radiogroup" aria-label="${copy.theme}">${themes}</div></nav>
<main>
<header class="top"><h1>${esc(spec.title)}</h1>${spec.subtitle ? `<p class="sub">${esc(spec.subtitle)}</p>` : ''}</header>
<section id="summary" aria-labelledby="summary-h"><h2 id="summary-h">${copy.summary}</h2>
<div class="tldr"><h3>${copy.tldr}</h3><ul>${spec.tldr.map((t) => `<li>${esc(t)}</li>`).join('')}</ul></div>
<div class="tiles">${tiles}</div></section>
${body}
<footer>${esc(spec.footer || spec.generated || '')}</footer>
</main>
<script>
${loadText('report.js')}</script>
</body>
</html>
`;
}

/** Build and self-check: refuses to hand back HTML that is invalid or reaches outside itself. */
export function buildChecked(spec) {
  const html = buildReport(spec);
  const problems = [...validateHtml(html), ...externalReferences(html).map((r) => `external reference: ${r}`)];
  if (problems.length) throw new Error(`report is not valid:\n- ${problems.join('\n- ')}`);
  return html;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const [specPath, out] = process.argv.slice(2);
  if (!specPath) { console.error('usage: node scripts/report-kit/build.mjs <spec.json> [out.html]'); process.exit(2); }
  const html = buildChecked(JSON.parse(readFileSync(specPath, 'utf8')));
  const target = out || specPath.replace(/\.json$/i, '') + '.html';
  writeFileSync(target, html);
  console.log(`wrote ${target} (${html.length} bytes)`);
}
