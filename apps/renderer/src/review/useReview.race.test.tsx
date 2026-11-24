import { useState } from 'react';
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { useReview } from './useChanges';

describe('IDX-1196 useReview accept failure', () => {
  it('a hunk that fails after the file mark was cleared keeps the host’s marks', async () => {
    let host: { path: string; hunkHash?: string }[] = [{ path: 'a.ts' }];
    const client = createFakeHost({
      'review.get': () => ({ accepted: host.map((m) => ({ ...m })), comments: [], note: null, fixSends: 0, shipHold: false }),
      'review.accept': (p) => {
        if (p.hunkHash === 'h2') throw new Error('conflict');
        host = p.on === false && p.hunkHash === undefined
          ? host.filter((m) => m.path !== p.path)
          : [...host, { path: p.path, ...(p.hunkHash ? { hunkHash: p.hunkHash } : {}) }];
        return {};
      },
    });
    function Probe() {
      const r = useReview('s1');
      const [phase, setPhase] = useState('idle');
      return (
        <>
          <output data-testid="marks">{JSON.stringify(r.accepted)}</output>
          <output data-testid="phase">{phase}</output>
          <button type="button" onClick={() => { setPhase('running'); void r.accept('a.ts', 'h3', false, ['h1', 'h2', 'h3']).then(() => setPhase('ok'), () => setPhase('err')); }}>unaccept</button>
        </>
      );
    }
    const { user } = renderWithIdx(<Probe />, { client });
    await waitFor(() => expect(screen.getByTestId('marks')).toHaveTextContent('[{"path":"a.ts"}]'));
    await user.click(screen.getByRole('button', { name: 'unaccept' }));
    await waitFor(() => expect(screen.getByTestId('phase')).toHaveTextContent('err'));
    await waitFor(() => expect(screen.getByTestId('marks')).toHaveTextContent('[{"path":"a.ts","hunkHash":"h1"}]'));
  });
});
