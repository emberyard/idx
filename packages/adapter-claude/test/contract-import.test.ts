import { describe, expectTypeOf, it } from 'vitest';
import type { ClaudeSessionDriver, IdxPermissionMode } from '../src/index.js';

describe('contract re-export', () => {
  it('re-exports the @idx/protocol/driver contract', () => {
    expectTypeOf<IdxPermissionMode>().toEqualTypeOf<'ask' | 'plan' | 'auto'>();
    expectTypeOf<ClaudeSessionDriver['kind']>().toEqualTypeOf<'claude'>();
  });
});
