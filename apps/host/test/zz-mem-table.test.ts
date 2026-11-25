import { it } from 'vitest';
import { writeFileSync } from 'node:fs';
import { computeBudget } from '../src/proc/resource-budget.js';
const GB = 1024 ** 3;
it('table', () => {
  const rows: string[] = ['| RAM | Available | Normal | Warn | Critical | Idle stop (normal/critical) | Reserve |', '|---|---|---|---|---|---|---|'];
  for (const [t, a] of [[8, 1], [8, 2], [8, 3.5], [8, 5], [16, 3], [16, 6], [16, 9], [24, 9.6], [32, 12.8], [192, 77]] as const) {
    const m = (p: 'normal' | 'warn' | 'critical') => computeBudget({ machine: { totalBytes: t * GB, availableBytes: a * GB, pressure: p, cpuCount: 8 }, liveChats: [] });
    rows.push(`| ${t} GB | ${a} GB | ${m('normal').maxLive} | ${m('warn').maxLive} | ${m('critical').maxLive} | ${m('normal').idleAutoMinutes} / ${m('critical').idleAutoMinutes} min | ${(m('normal').reserveBytes / GB).toFixed(1)} GB |`);
  }
  writeFileSync(process.env.TABLE_OUT ?? '/tmp/mem-scratch/table.md', rows.join('\n') + '\n');
});
