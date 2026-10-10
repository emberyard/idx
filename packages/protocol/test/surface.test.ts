import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as P from '../src/index.js';

const BROWSER_SAFE = [
  'src/index.ts', 'src/config.ts', 'src/driver.ts', 'src/schemas/index.ts', 'src/schemas/entities.ts',
  'src/schemas/methods.ts', 'src/schemas/events.ts', 'src/rpc/index.ts', 'src/rpc/wire.ts', 'src/rpc/client.ts',
];

/** Runtime imports/re-exports of node built-ins or ws. `import type` is erased and therefore allowed. */
const RUNTIME_NODE_IMPORT = /^\s*(?:import|export)\s+(?!type\b)[^;]*?from\s+['"](?:node:[^'"]+|ws)['"]/m;

describe('public surface', () => {
  it('exposes schemas, rpc, config and driver namespaces without the node server', () => {
    expect(P.schemas.Project).toBeDefined();
    expect(P.rpc.createRpcClient).toBeTypeOf('function');
    expect(P.config.EAGER_RESUME_COUNT).toBe(8);
    expect(P.PRODUCT_NAME).toBe('IDX');
    expect(P.methods['host.ping']).toBeDefined();
    expect(P.Part.parse({ type: 'text', text: 'x' })).toEqual({ type: 'text', text: 'x' });
    expect(P.driver).toBeDefined();
    expect((P as Record<string, unknown>)['startRpcServer']).toBeUndefined();
  });

  it('guard regex catches runtime imports and ignores type-only ones', () => {
    expect(RUNTIME_NODE_IMPORT.test("import { x } from 'node:fs';")).toBe(true);
    expect(RUNTIME_NODE_IMPORT.test("import { WebSocket } from 'ws';")).toBe(true);
    expect(RUNTIME_NODE_IMPORT.test("import type { EventEmitter } from 'node:events';")).toBe(false);
  });

  it.each(BROWSER_SAFE)('%s imports no node built-ins or ws at runtime', (file) => {
    const text = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    expect(text).not.toMatch(RUNTIME_NODE_IMPORT);
  });
});

describe('naming', () => {
  it('exports the §5 Window entity as AppWindow so it never shadows the DOM Window', () => {
    expect(P.AppWindow).toBeDefined();
    expect((P as Record<string, unknown>)['Window']).toBeUndefined();
  });
});
