import { ArrowLeft, ArrowRight, Camera, ExternalLink, Globe, Plus, RotateCw, Server, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { type BrowserState, preload } from '../host/preload';
import { cn } from '../lib/cn';
import { useActions, useIdx } from '../store/context';
import { Button, EmptyState, IconButton, Input, toast } from '../ui';
import { NativeViewHost } from './NativeViewHost';

export function normalizeUrl(input: string): string {
  const v = input.trim();
  if (/^[a-z][\w+.-]*:\/\//i.test(v)) return v;
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?/i.test(v)) return `http://${v}`;
  return `https://${v}`;
}
const EMPTY: BrowserState = { tabs: [], canGoBack: false, canGoForward: false, loading: false };

export function BrowserView({ projectId }: { projectId: string }) {
  const api = preload().browser;
  const [state, setState] = useState<BrowserState>(EMPTY);
  const active = state.tabs.find((t) => t.active) ?? null;
  const [address, setAddress] = useState('');
  useEffect(() => api.onState(projectId, setState), [api, projectId]);
  useEffect(() => setAddress(active?.url ?? ''), [active?.url]);
  const actions = useActions();
  const dev = useIdx((s) => s.devServers[projectId]);
  const showDev = dev && !dev.dismissed && !state.tabs.some((t) => t.url.startsWith(dev.url)) ? dev.url : null;
  const attachScreenshot = async () => {
    const path = await api.capture(projectId);
    if (path) actions.attachToComposer([path]);
    else toast({ title: "Couldn't capture the page", tone: 'warning' });
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div role="tablist" aria-label="Browser tabs" className="flex items-center gap-1 overflow-x-auto px-2 pt-2">
        {state.tabs.map((t) => (
          <div key={t.id} className={cn('flex h-control-xs items-center rounded-md text-xs', t.active ? 'bg-hover text-foreground' : 'text-muted-foreground')}>
            <button type="button" role="tab" aria-selected={t.active} onClick={() => api.selectTab(projectId, t.id)} className="max-w-file-tree truncate px-2">{t.title || t.url}</button>
            <IconButton label={`Close ${t.title || t.url}`} size="xs" variant="ghost-muted" onClick={() => api.closeTab(projectId, t.id)}><X /></IconButton>
          </div>
        ))}
        <IconButton label="New tab" size="xs" variant="ghost-muted" onClick={() => api.newTab(projectId)}><Plus /></IconButton>
      </div>
      <form className="flex items-center gap-1 p-2" onSubmit={(e) => { e.preventDefault(); if (address.trim()) api.navigate(projectId, normalizeUrl(address)); }}>
        <IconButton label="Back" size="sm" variant="ghost-muted" disabled={!state.canGoBack} onClick={() => api.back(projectId)}><ArrowLeft /></IconButton>
        <IconButton label="Forward" size="sm" variant="ghost-muted" disabled={!state.canGoForward} onClick={() => api.forward(projectId)}><ArrowRight /></IconButton>
        <IconButton label="Reload" size="sm" variant="ghost-muted" onClick={() => api.reload(projectId)}><RotateCw className={cn(state.loading && 'animate-pulse-status')} /></IconButton>
        <Input aria-label="Address" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="localhost:3000" />
        <IconButton label="Attach page screenshot to chat" size="sm" variant="ghost-muted" disabled={!active} onClick={() => void attachScreenshot()}><Camera /></IconButton>
        <IconButton label="Open in default browser" size="sm" variant="ghost-muted" disabled={!active} onClick={() => active && void preload().openExternal(active.url)}><ExternalLink /></IconButton>
      </form>
      {showDev ? (
        <div role="status" aria-label="Dev server" className="mx-2 mb-2 flex items-center gap-2 rounded-lg border border-border bg-card px-2 py-1 text-xs">
          <Server aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />
          <span className="min-w-0 flex-1 truncate">Dev server in the terminal: <span className="font-mono">{showDev.replace(/^https?:\/\//, '')}</span></span>
          <Button size="xs" variant="outline" aria-label={`Open ${showDev}`} onClick={() => api.newTab(projectId, showDev)}>Open</Button>
          <IconButton label="Dismiss dev server" size="xs" variant="ghost-muted" onClick={() => actions.dismissDevServer(projectId)}><X /></IconButton>
        </div>
      ) : null}
      {/* The native view's box always fills the rest of the panel; with no page the empty state sits centred on it. */}
      <div data-testid="browser-body" className="relative flex min-h-0 flex-1 flex-col">
        <NativeViewHost projectId={projectId} />
        {state.tabs.length === 0 ? (
          <div className="absolute inset-0 flex items-center justify-center">
            <EmptyState icon={Globe} title="No page open" description="Type an address above. Each project keeps its own cookies and logins." />
          </div>
        ) : null}
      </div>
    </div>
  );
}
