import { describe, expect, it } from 'vitest';
import { fakeDrop } from '../test/fakeDrop';
import { dragHasFiles, dragMayBeFolder, dropOwner, filesOf, foldersOf, readDrop } from './dropModel';

describe('IDX-390: reading a Finder drag', () => {
  const path = (f: File) => `/Users/r/${f.name}`;
  it('tells a folder from a file by the entry Finder gives, and keeps the disk path', () => {
    const d = readDrop(fakeDrop([{ name: 'site', dir: true }, { name: 'shot.png', type: 'image/png' }, { name: 'notes' }]), path);
    expect(foldersOf(d)).toEqual(['/Users/r/site']);
    expect(filesOf(d).map((e) => e.path)).toEqual(['/Users/r/shot.png', '/Users/r/notes']);
  });
  it('a dragged item with no disk path (from a web page) is never a folder to open', () => {
    expect(foldersOf(readDrop(fakeDrop([{ name: 'x', dir: true }]), () => ''))).toEqual([]);
  });
  it('falls back to dt.files (no items): everything is a file', () => {
    const dt = { types: ['Files'], files: [new File([], 'a')] } as unknown as DataTransfer;
    expect(foldersOf(readDrop(dt, path))).toEqual([]);
    expect(filesOf(readDrop(dt, path))).toHaveLength(1);
  });
  it('during the drag a folder shows as an item with no type; typed files do not', () => {
    expect(dragMayBeFolder(fakeDrop([{ name: 'site' }]))).toBe(true);
    expect(dragMayBeFolder(fakeDrop([{ name: 'a.png', type: 'image/png' }, { name: 'b.pdf', type: 'application/pdf' }]))).toBe(false);
    expect(dragMayBeFolder(fakeDrop([{ name: 'a.png', type: 'image/png' }, { name: 'site' }]))).toBe(true);
    expect(dragHasFiles({ types: ['text/plain'] } as unknown as DataTransfer)).toBe(false);
    expect(dragHasFiles(fakeDrop([{ name: 'a' }]))).toBe(true);
  });
  it('finds the surface that owns a drop', () => {
    document.body.innerHTML = '<form data-drop-owner="composer"><textarea></textarea></form><div id="x"></div>';
    expect(dropOwner(document.querySelector('textarea'))).toBe('composer');
    expect(dropOwner(document.getElementById('x'))).toBeNull();
    expect(dropOwner(null)).toBeNull();
  });
});
