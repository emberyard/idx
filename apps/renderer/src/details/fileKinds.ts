/**
 * ticket 263-266: what kind of preview a file gets, from its extension. The kind decides the Preview tab; every text kind also has
 * Source. Pure; nothing here reads a file.
 */
export type FileKind = 'markdown' | 'html' | 'image' | 'svg' | 'pdf' | 'video' | 'audio' | 'csv' | 'json' | 'notebook' | 'text' | 'code';

const EXT: Readonly<Record<string, FileKind>> = {
  md: 'markdown', mdx: 'markdown', markdown: 'markdown',
  html: 'html', htm: 'html',
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', avif: 'image', bmp: 'image', ico: 'image', heic: 'image', heif: 'image', tif: 'image', tiff: 'image', jp2: 'image',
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

/**
 * Ticket 1788: the syntax-highlight language of a file, from its extension (about fifty). The names are the highlighter's own; each language file
 * loads only when a file of that language is opened (see chat/highlight.ts), so this table costs a few hundred bytes and nothing else.
 */
const LANG: Readonly<Record<string, string>> = {
  js: 'javascript', mjs: 'javascript', cjs: 'javascript', ts: 'typescript', mts: 'typescript', cts: 'typescript', tsx: 'tsx', jsx: 'jsx', json: 'json', jsonc: 'jsonc', json5: 'json5',
  css: 'css', scss: 'scss', sass: 'sass', less: 'less', html: 'html', htm: 'html', vue: 'vue', svelte: 'svelte', astro: 'astro', xml: 'xml', xsl: 'xml', plist: 'xml',
  py: 'python', pyi: 'python', rb: 'ruby', php: 'php', java: 'java', kt: 'kotlin', kts: 'kotlin', scala: 'scala', groovy: 'groovy', gradle: 'groovy',
  c: 'c', h: 'c', cpp: 'cpp', cc: 'cpp', cxx: 'cpp', hpp: 'cpp', hh: 'cpp', cs: 'csharp', m: 'objective-c', mm: 'objective-cpp', swift: 'swift',
  go: 'go', rs: 'rust', zig: 'zig', dart: 'dart', lua: 'lua', pl: 'perl', pm: 'perl', r: 'r', jl: 'julia', ex: 'elixir', exs: 'elixir', erl: 'erlang',
  hs: 'haskell', ml: 'ocaml', clj: 'clojure', cljs: 'clojure', nix: 'nix', sol: 'solidity', vim: 'vim',
  sh: 'bash', bash: 'bash', zsh: 'zsh', fish: 'fish', ps1: 'powershell', bat: 'bat', cmd: 'bat',
  yml: 'yaml', yaml: 'yaml', toml: 'toml', ini: 'ini', cfg: 'ini', conf: 'ini', properties: 'properties', env: 'dotenv',
  sql: 'sql', prisma: 'prisma', graphql: 'graphql', gql: 'graphql', proto: 'proto', tf: 'terraform', hcl: 'hcl', cmake: 'cmake', diff: 'diff', patch: 'diff',
  tex: 'latex', mdx: 'mdx', glsl: 'glsl', wgsl: 'wgsl',
};
/** Files known by their whole name (no extension, or a dot-file). */
const LANG_BY_NAME: Readonly<Record<string, string>> = {
  dockerfile: 'dockerfile', makefile: 'makefile', gnumakefile: 'makefile', gemfile: 'ruby', rakefile: 'ruby', podfile: 'ruby', vagrantfile: 'ruby', jenkinsfile: 'groovy',
  '.bashrc': 'bash', '.bash_profile': 'bash', '.zshrc': 'zsh', '.zprofile': 'zsh', '.profile': 'bash', '.env': 'dotenv', '.editorconfig': 'ini', '.gitconfig': 'ini',
  '.npmrc': 'ini', '.babelrc': 'json', '.eslintrc': 'json', '.prettierrc': 'json', 'cmakelists.txt': 'cmake',
};
/** The syntax-highlight language of a file, from its name or extension (undefined = plain). */
export function langFor(path: string): string | undefined {
  const name = (path.split('/').pop() ?? '').toLowerCase();
  const whole = LANG_BY_NAME[name];
  if (whole) return whole;
  if (name.startsWith('.env.')) return 'dotenv';
  const dot = name.lastIndexOf('.');
  return dot < 0 ? undefined : LANG[name.slice(dot + 1)];
}
