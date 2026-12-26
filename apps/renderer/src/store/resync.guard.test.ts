import { describe, expect, it } from 'vitest';
import { RESYNC_EXCEPTIONS, keepsHostData, registers } from './resync.guardRule';

/**
 * ticket 1876: a file that keeps something it read from the host must say how it catches up after a reconnect: register in `store/resync`,
 * or be listed (with why) in RESYNC_EXCEPTIONS.
 */
const files = import.meta.glob(['../**/*.ts', '../**/*.tsx', '!../**/*.test.ts', '!../**/*.test.tsx', '!../test/**', '!../host/**'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;
const name = (path: string): string => path.replace(/^\.\.\//, '').replace(/^\.\//, 'store/');

describe('catching up after a reconnect', () => {
  it('every file that keeps host data registers with store/resync', () => {
    const missing = Object.entries(files)
      .filter(([path, text]) => keepsHostData(text).length > 0 && !registers(text) && !(name(path) in RESYNC_EXCEPTIONS))
      .map(([path, text]) => `${name(path)}: ${keepsHostData(text).join(' ')}`);
    expect(missing).toEqual([]);
  });

  it('every exception still needs to be one', () => {
    const byName = new Map(Object.entries(files).map(([path, text]) => [name(path), text]));
    const stale = Object.keys(RESYNC_EXCEPTIONS).filter((n) => { const text = byName.get(n); return text === undefined || keepsHostData(text).length === 0 || registers(text); });
    expect(stale).toEqual([]);
  });

  it('the rule sees a read and an event subscription, and lets a useAsync read through', () => {
    expect(keepsHostData("useEffect(() => { client.call('work.list', {}).then(set); }, []);")).toEqual(['work.list']);
    expect(keepsHostData("client.on('work.changed', read);")).toEqual(['on:work.changed']);
    expect(keepsHostData("const a = useAsync(() => client.call('work.list', { x: (1) }), []);")).toEqual([]);
    expect(keepsHostData("await client.call('session.send', p);")).toEqual([]);
  });
});
