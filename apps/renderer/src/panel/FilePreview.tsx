import { UNITS } from '#config';
import { FileQuestion } from 'lucide-react';
import { CodeBlock } from '../chat/CodeBlock';
import { LazyMarkdown as Markdown } from '../chat/LazyMarkdown';
import { fileUrl, joinPath } from '../lib/fileUrl';
import { useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { useEditor } from '../lib/editor';
import { AsyncBoundary, Button, EmptyState, SkeletonList } from '../ui';

export type PreviewKind = 'markdown' | 'image' | 'video' | 'pdf' | 'code';
export function previewKind(path: string): PreviewKind {
  const ext = path.split('.').pop()?.toLowerCase() ?? '';
  if (['md', 'mdx', 'markdown'].includes(ext)) return 'markdown';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'heic'].includes(ext)) return 'image';
  if (['mp4', 'mov', 'webm', 'm4v'].includes(ext)) return 'video';
  if (ext === 'pdf') return 'pdf';
  return 'code';
}
const LANG: Record<string, string> = { js: 'javascript', mjs: 'javascript', cjs: 'javascript', ts: 'typescript', tsx: 'tsx', jsx: 'jsx', json: 'json', css: 'css', html: 'html', py: 'python', sh: 'bash', yml: 'yaml', yaml: 'yaml', toml: 'toml', rs: 'rust', go: 'go', swift: 'swift', sql: 'sql' };
export const langFor = (path: string): string | undefined => LANG[path.split('.').pop()?.toLowerCase() ?? ''];

/** `line` (ticket 317): scroll to and mark that line of a code file; `lineNonce` re-runs it when the same line is asked for again. */
export function FilePreview({ root, path, line, lineNonce }: { root: string; path: string; line?: number | undefined; lineNonce?: number | undefined }) {
  const client = useClient();
  const editor = useEditor();
  const kind = previewKind(path);
  const abs = joinPath(root, path);
  const text = useAsync(
    () => (kind === 'markdown' || kind === 'code' ? client.call('files.read', { root, path }) : Promise.resolve(null)),
    [root, path, kind],
  );
  if (kind === 'image') return <img src={fileUrl(abs)} alt={path.split('/').pop() ?? path} className="m-auto max-h-full max-w-full object-contain p-3" />;
  if (kind === 'video') return <video src={fileUrl(abs)} controls className="m-auto max-h-full max-w-full p-3" />;
  if (kind === 'pdf') return <iframe title={path} src={fileUrl(abs)} className="min-h-0 w-full flex-1 border-0" />;
  return (
    <AsyncBoundary status={text.status} error={text.error} isEmpty={!text.data} onRetry={text.retry} errorTitle="Couldn't read this file"
      skeleton={<div className="p-3"><SkeletonList rows={6} rowClassName="h-control-xs" label="Loading file" /></div>}
      empty={<EmptyState compact icon={FileQuestion} title="Nothing to show" />}>
      {text.data?.kind === 'binary' ? (
        <EmptyState compact icon={FileQuestion} title="Binary file" description="No text preview for this file type." />
      ) : text.data?.kind === 'too_large' ? (
        <EmptyState compact icon={FileQuestion} title="Too large to preview" description={`${Math.round(text.data.size / UNITS.kb)} KB. Open it in your editor instead.`}
          action={<Button size="xs" variant="outline" onClick={() => editor.open(abs)}>Open in {editor.label}</Button>} />
      ) : text.data?.kind === 'text' ? (
        kind === 'markdown'
          ? <div className="overflow-y-auto p-4"><Markdown text={text.data.text} /></div>
          : <div className="overflow-auto px-2"><CodeBlock code={text.data.text} lang={langFor(path)} lineNumbers {...(line !== undefined ? { targetLine: line, targetNonce: lineNonce } : {})} /></div>
      ) : null}
    </AsyncBoundary>
  );
}
