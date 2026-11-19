// IDX-1232: JSON + HTML report. Defects group by root component.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export function fingerprint(d) {
  return [d.check, d.surface, d.theme, d.size, d.root, (d.text || '').slice(0, 40), d.detail].join('|');
}

/** A rule excuses a defect. `if.dataSize` limits target hits to those sizes. `if.min` is the smaller side still accepted. */
export function excused(d, allow) {
  for (const rule of allow.rules ?? []) {
    if (rule.check && rule.check !== d.check) continue;
    if (rule.surface && rule.surface !== d.surface) continue;
    if (rule.theme && rule.theme !== d.theme) continue;
    if (rule.root && rule.root !== d.root) continue;
    if (rule.if?.dataSize && !rule.if.dataSize.includes(d.dataSize)) continue;
    if (rule.if?.detailIncludes && !String(d.detail ?? '').includes(rule.if.detailIncludes)) continue;
    if (rule.if?.min != null && d.check === 'target') {
      const m = /(\d+)x(\d+)/.exec(d.detail || '');
      if (!m) continue;
      const small = Math.min(Number(m[1]), Number(m[2]));
      if (small < rule.if.min) continue;
    }
    return rule.reason;
  }
  const id = fingerprint(d);
  const hit = (allow.entries ?? []).find((e) => e.id === id);
  return hit?.reason ?? null;
}

export function summarise(defects) {
  const counts = {};
  for (const d of defects) counts[d.check] = (counts[d.check] ?? 0) + 1;
  return counts;
}

export function writeReport(dir, { defects, meta }) {
  mkdirSync(dir, { recursive: true });
  const counts = summarise(defects);
  const payload = { meta, counts, total: defects.length, defects };
  writeFileSync(join(dir, 'ui-sweep.json'), JSON.stringify(payload, null, 2));
  const groups = new Map();
  for (const d of defects) {
    const k = d.root || 'page';
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(d);
  }
  const cards = [...groups.entries()].sort((a, b) => b[1].length - a[1].length).map(([root, items]) => {
    const rows = items.slice(0, 24).map((d) => {
      const img = d.crop ? `<img src="${d.crop}" alt="">` : '';
      return `<figure>${img}<figcaption><b>${d.check}</b> ${d.surface} ${d.size} ${d.theme}<br>${escapeHtml(d.detail || d.text || '')}${d.excuse ? `<br><i>${escapeHtml(d.excuse)}</i>` : ''}</figcaption></figure>`;
    }).join('');
    return `<section><h2>${escapeHtml(root)} <span>${items.length}</span></h2><div class="grid">${rows}</div></section>`;
  }).join('');
  const countRow = Object.entries(counts).map(([k, n]) => `<li>${k}: ${n}</li>`).join('') || '<li>none</li>';
  const html = `<!doctype html><meta charset="utf-8"><title>UI sweep</title>
<style>
  body { font: 14px/1.4 ui-sans-serif, system-ui, sans-serif; margin: 24px; background: #111; color: #eee; }
  h1 { font-size: 22px; } h2 { font-size: 16px; margin-top: 28px; } h2 span { color: #aaa; font-weight: 400; }
  .grid { display: flex; flex-wrap: wrap; gap: 12px; }
  figure { width: 280px; margin: 0; background: #1c1c1c; border-radius: 8px; overflow: hidden; }
  img { width: 100%; height: 140px; object-fit: cover; object-position: top left; background: #000; }
  figcaption { padding: 8px; font-size: 12px; color: #ccc; }
  ul { display: flex; gap: 16px; flex-wrap: wrap; padding: 0; list-style: none; }
</style>
<h1>UI defect sweep</h1>
<p>${defects.length} defects · ${escapeHtml(meta.when)} · ${escapeHtml(meta.source)}</p>
<ul>${countRow}</ul>
${cards || '<p>No defects.</p>'}
`;
  writeFileSync(join(dir, 'index.html'), html);
  return payload;
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}
