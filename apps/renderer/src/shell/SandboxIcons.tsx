import type { SVGProps } from 'react';

/**
 * ticket 1772: the sandbox project's icon is the SAME folder as a normal project (closed and open, the exact lucide
 * Folder / FolderOpen outlines) with a small solid flask inside, so a sandbox reads as a kind of folder and not as a
 * different thing. Drawn in the lucide style (24 grid, currentColor, round caps, stroke 2) so size, stroke and colour
 * follow the row exactly like the plain folders. The flask is filled (a 2-wide outline is unreadable at 14 px).
 */
const BASE: SVGProps<SVGSVGElement> = { xmlns: 'http://www.w3.org/2000/svg', width: 24, height: 24, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round' };
const FLASK = { fill: 'currentColor', strokeWidth: 1 } as const;

export function FolderFlask(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...BASE} {...props} className={['lucide lucide-folder-flask', props.className].filter(Boolean).join(' ')}>
      <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
      <path {...FLASK} d="M10.9 8.5h2.2v4l3.5 5.2a1 1 0 0 1-.85 1.55H8.25a1 1 0 0 1-.85-1.55l3.5-5.2Z" />
    </svg>
  );
}

export function FolderOpenFlask(props: SVGProps<SVGSVGElement>) {
  return (
    <svg {...BASE} {...props} className={['lucide lucide-folder-open-flask', props.className].filter(Boolean).join(' ')}>
      <path d="m6 14 1.5-2.9A2 2 0 0 1 9.24 10H20a2 2 0 0 1 1.94 2.5l-1.54 6a2 2 0 0 1-1.95 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.69.9l.81 1.2a2 2 0 0 0 1.67.9H18a2 2 0 0 1 2 2v2" />
      <path {...FLASK} d="M11.6 11.5h2.2v3l2.8 3.4a.8.8 0 0 1-.65 1.3H9.45a.8.8 0 0 1-.65-1.3l2.8-3.4Z" />
    </svg>
  );
}
