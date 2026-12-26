import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LABS, renderKnowledgeTransfer } from '#config';
import { PAGE_LIST } from './settingsIndex';
import { SETTINGS_LOOK } from '@idx/protocol/config-settings-look';

const ktPath = join(process.cwd(), '../..', 'docs/KT.md');
const pages = (rows: readonly { id: string; label: string }[]) => rows.map((r) => ({ id: r.id, label: r.label }));

describe('ticket 205 handover page', () => {
  it('docs/KT.md matches the Settings pages and the Labs list', () => {
    const text = renderKnowledgeTransfer(pages(SETTINGS_LOOK.items), pages(PAGE_LIST));
    if (process.env.UPDATE_KT === '1') writeFileSync(ktPath, text);
    expect(readFileSync(ktPath, 'utf8')).toBe(text);
    for (const f of LABS.features) expect(text).toContain(f.name);
    for (const s of PAGE_LIST) expect(text).toContain(`- ${s.label} (\`${s.id}\`)`);
    for (const s of SETTINGS_LOOK.items) expect(text).toContain(`- ${s.label} (\`${s.id}\`)`);
  });
});
