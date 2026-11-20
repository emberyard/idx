/**
 * ticket 263-266: what kind of preview a file gets, from its extension. The kind decides the Preview tab; every text kind also has
 * Source. Pure; nothing here reads a file.
 */
export type FileKind = 'markdown' | 'html' | 'image' | 'svg' | 'pdf' | 'video' | 'audio' | 'csv' | 'json' | 'notebook' | 'text' | 'code';

const EXT: Readonly<Record<string, FileKind>> = {
  md: 'markdown', mdx: 'markdown', markdown: 'markdown',
  html: 'html', htm: 'html',
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', avif: 'image', bmp: 'image', ico: 'image', heic: 'image',
  svg: 'svg',
  pdf: 'pdf',
  mp4: 'video', mov: 'video', webm: 'video', m4v: 'video',
  // ticket 1247: sound plays in the panel too.
  mp3: 'audio', m4a: 'audio', wav: 'audio', ogg: 'audio', oga: 'audio', aac: 'audio', flac: 'audio', opus: 'audio',
  csv: 'csv', tsv: 'csv',
  json: 'json', jsonl: 'text', geojson: 'json',
  ipynb: 'notebook',
  txt: 'text', log: 'text', out: 'text', text: 'text',
};

export const extOf = (path: string): string => path.split('/').pop()?.split('.').slice(1).pop()?.toLowerCase() ?? '';
export function fileKindOf(path: string): FileKind {
  return EXT[extOf(path)] ?? 'code';
}

/** Kinds read as text from the host (the rest load through the app's file scheme). */
export const isTextKind = (k: FileKind): boolean => k !== 'image' && k !== 'svg' && k !== 'pdf' && k !== 'video' && k !== 'audio';
/** Kinds whose Preview differs from their Source tab. */
export const hasSourceTab = (k: FileKind): boolean => k === 'markdown' || k === 'html' || k === 'svg' || k === 'csv' || k === 'json' || k === 'notebook';

/** ticket 380: what a kind is called to a person (the file view's facts line, a sent-file card). */
export const FILE_KIND_LABEL: Readonly<Record<FileKind, string>> = {
  markdown: 'Markdown', html: 'HTML page', image: 'Image', svg: 'SVG image', pdf: 'PDF', video: 'Video', audio: 'Sound', csv: 'Table', json: 'JSON', notebook: 'Notebook', text: 'Text', code: 'Source file',
};

const LANG: Readonly<Record<string, string>> = { js: 'javascript', mjs: 'javascript', cjs: 'javascript', ts: 'typescript', tsx: 'tsx', jsx: 'jsx', json: 'json', css: 'css', html: 'html', py: 'python', sh: 'bash', yml: 'yaml', yaml: 'yaml', toml: 'toml', rs: 'rust', go: 'go', swift: 'swift', sql: 'sql' };
/** The syntax-highlight language of a file, from its extension (undefined = plain). */
export const langFor = (path: string): string | undefined => LANG[path.split('.').pop()?.toLowerCase() ?? ''];
