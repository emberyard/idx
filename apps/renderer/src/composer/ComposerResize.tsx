import { COMPOSER } from '#config';
import { type CSSProperties, useState } from 'react';
import { useWindowSize } from '../lib/useWindowSize';
import { clamp, composerBounds, DEFAULT_SIZES } from '../shell/layout';
import { useActions, useIdx } from '../store/context';
import { ResizeHandle } from '../ui';

/**
 * The composer's text area grows with its content up to a max height the user drags with the top edge
 * (config LAYOUT.composer: min 72, max half the viewport). While dragging, the box previews at that height.
 */
export function useComposerResize() {
  const actions = useActions();
  const stored = useIdx((s) => s.sizes.composer);
  const { height } = useWindowSize();
  const [dragging, setDragging] = useState(false);
  const bounds = composerBounds(height);
  const maxHeight = clamp(stored, bounds);
  const style: CSSProperties = dragging ? { maxHeight, minHeight: maxHeight } : { maxHeight };
  const edge = (
    <ResizeHandle orientation="horizontal" label={COMPOSER.resizeLabel} direction={-1}
      value={maxHeight} min={bounds.min} max={bounds.max} defaultValue={DEFAULT_SIZES.composer}
      onChange={(v) => actions.resize('composer', v)}
      onDragChange={(d) => { setDragging(d); actions.setResizing(d); }}
      stretch={false} className="absolute inset-x-6 top-0 -translate-y-1/2" />
  );
  return { style, edge };
}
