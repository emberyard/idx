import { useCallback, useState } from 'react';
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { FileDiff } from '../host/rpc';
import { renderWithIdx } from '../test/render';
import { useParsed } from './useChanges';

const patch = '@@ -1,1 +1,1 @@\n-a\n+b\n';
const file = (hashes?: string[]): FileDiff => ({ path: 'a.ts', patch, add: 1, del: 1, status: 'modified', ...(hashes ? { hunkHashes: hashes } : {}) });

function Probe({ files }: { files: readonly FileDiff[] }) {
  const rel = useCallback((p: string) => p, []);
  const parsed = useParsed(files, rel);
  const hash = parsed.done ? (parsed.models[0]?.hunks[0]?.hash ?? 'none') : 'pending';
  return <output data-testid="hash">{hash}</output>;
}

describe('IDX-1196 useParsed cache', () => {
  it('does not reuse a hunk hash after the host sends hunkHashes for the same patch', async () => {
    function Harness() {
      const [files, setFiles] = useState<readonly FileDiff[]>([file()]);
      return (
        <>
          <Probe files={files} />
          <button type="button" onClick={() => setFiles([file(['bbb'])])}>hashes</button>
        </>
      );
    }
    const { user } = renderWithIdx(<Harness />);
    await waitFor(() => expect(screen.getByTestId('hash').textContent).not.toBe('pending'));
    expect(screen.getByTestId('hash').textContent).not.toBe('bbb');
    await user.click(screen.getByRole('button', { name: 'hashes' }));
    await waitFor(() => expect(screen.getByTestId('hash')).toHaveTextContent('bbb'));
  });
});
