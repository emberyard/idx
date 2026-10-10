import { FileQuestion } from 'lucide-react';
import { CodeBlock } from '../chat/CodeBlock';
import { LazyMarkdown as Markdown } from '../chat/LazyMarkdown';
import { fileUrl, joinPath } from '../lib/fileUrl';
import { useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { AsyncBoundary, EmptyState, SkeletonList } from '../ui';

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

export function FilePreview({ projectId, root, path }: { projectId: string; root: string; path: string }) {
  const client = useClient();
  const kind = previewKind(path);
  const abs = joinPath(root, path);
  const text = useAsync(
    () => (kind === 'markdown' || kind === 'code' ? client.call('files.read', { projectId, path }) : Promise.resolve(null)),
    [projectId, path, kind],
  );
  if (kind === 'image') return <img src={fileUrl(abs)} alt={path.split('/').pop() ?? path} className="m-auto max-h-full max-w-full object-contain p-3" />;
  if (kind === 'video') return <video src={fileUrl(abs)} controls className="m-auto max-h-full max-w-full p-3" />;
  if (kind === 'pdf') return <iframe title={path} src={fileUrl(abs)} className="min-h-0 w-full flex-1 border-0" />;
  return (
    <AsyncBoundary status={text.status} error={text.error} isEmpty={!text.data} onRetry={text.retry} errorTitle="Couldn't read this file"
      skeleton={<div className="p-3"><SkeletonList rows={6} rowClassName="h-control-xs" label="Loading file" /></div>}
      empty={<EmptyState compact icon={FileQuestion} title="Nothing to show" />}>
      {text.data?.kind === 'binary' ? (
        <EmptyState compact icon={FileQuestion} title="No preview for this file type" description={text.data.mime} />
      ) : text.data?.kind === 'text' ? (
        kind === 'markdown'
          ? <div className="overflow-y-auto p-4"><Markdown text={text.data.text} /></div>
          : <div className="overflow-auto px-2"><CodeBlock code={text.data.text} lang={langFor(path)} lineNumbers /></div>
      ) : null}
    </AsyncBoundary>
  );
}
