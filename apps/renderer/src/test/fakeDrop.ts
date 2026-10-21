/** IDX-390 */
/** A DataTransfer as Chromium gives it inside a drop: a folder is an item with no type whose entry is a directory. */
export function fakeDrop(items: Array<{ name: string; type?: string; dir?: boolean }>): DataTransfer {
  const files = items.map((i) => new File([], i.name, { type: i.type ?? '' }));
  return {
    types: ['Files'],
    files,
    items: items.map((i, n) => ({ kind: 'file', type: i.type ?? '', getAsFile: () => files[n], webkitGetAsEntry: () => ({ isDirectory: i.dir === true }) })),
    dropEffect: 'none',
  } as unknown as DataTransfer;
}
