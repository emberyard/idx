import { describe, expect, it } from 'vitest';
import { decideOpen, type OpenFacts, type OpenMode } from './open-rule';

const f = (o: Partial<OpenFacts> & { mode: OpenMode }): OpenFacts => ({ owner: undefined, from: 'A', fromLocked: false, ownerSize: 1, ...o });

describe('decideOpen (IDX-165)', () => {
  it('default, open nowhere: a tab here, or a new window when this one is locked or not a project window', () => {
    expect(decideOpen(f({ mode: 'default' }))).toEqual({ do: 'here' });
    expect(decideOpen(f({ mode: 'default', fromLocked: true }))).toEqual({ do: 'new-window' });
    expect(decideOpen(f({ mode: 'default', from: undefined }))).toEqual({ do: 'new-window' });
  });
  it('default, open elsewhere: focus it there, locked or not', () => {
    expect(decideOpen(f({ mode: 'default', owner: 'B' }))).toEqual({ do: 'focus', windowId: 'B' });
    expect(decideOpen(f({ mode: 'default', owner: 'B', fromLocked: true }))).toEqual({ do: 'focus', windowId: 'B' });
  });
  it('default, open here: stays here (even in a locked window)', () => {
    expect(decideOpen(f({ mode: 'default', owner: 'A', fromLocked: true }))).toEqual({ do: 'here' });
  });
  it('newWindow: open nowhere → new window; open in a group → moved out; alone in its window → focused', () => {
    expect(decideOpen(f({ mode: 'newWindow' }))).toEqual({ do: 'new-window' });
    expect(decideOpen(f({ mode: 'newWindow', fromLocked: true }))).toEqual({ do: 'new-window' });
    expect(decideOpen(f({ mode: 'newWindow', owner: 'B', ownerSize: 3 }))).toEqual({ do: 'move-to-new-window', windowId: 'B' });
    expect(decideOpen(f({ mode: 'newWindow', owner: 'A', ownerSize: 2 }))).toEqual({ do: 'move-to-new-window', windowId: 'A' });
    expect(decideOpen(f({ mode: 'newWindow', owner: 'B', ownerSize: 1 }))).toEqual({ do: 'focus', windowId: 'B' });
  });
  it('bringHere: open elsewhere → moved here; locked → ask to unlock; open here or nowhere → as default', () => {
    expect(decideOpen(f({ mode: 'bringHere', owner: 'B' }))).toEqual({ do: 'bring-here', windowId: 'B' });
    expect(decideOpen(f({ mode: 'bringHere', owner: 'B', fromLocked: true }))).toEqual({ do: 'ask-unlock', windowId: 'A' });
    expect(decideOpen(f({ mode: 'bringHere', owner: 'A' }))).toEqual({ do: 'here' });
    expect(decideOpen(f({ mode: 'bringHere' }))).toEqual({ do: 'here' });
    expect(decideOpen(f({ mode: 'bringHere', from: undefined, owner: 'B' }))).toEqual({ do: 'focus', windowId: 'B' });
  });
});
