import { ABOUT } from '#config';
import { productName } from '../lib/productName';
import { ArrowLeft, ExternalLink, PackageOpen } from 'lucide-react';
import { useMemo, useState } from 'react';
import { preload } from '../host/preload';
import { useAsync } from '../lib/useAsync';
import { useActions, useClient } from '../store/context';
import { AsyncBoundary, Badge, Button, EmptyState, IconButton, Input, SkeletonList, toast } from '../ui';
import { Card, Row } from './parts';
import { useUpdateStatus } from '../shell/UpdatePill';

/** Set by the renderer build from `git rev-parse --short HEAD` (vite.config.ts); empty in a tree without git. */
const BUILD_COMMIT: string = import.meta.env.VITE_BUILD_COMMIT ?? '';

interface Notice { name: string; version: string; license: string; repository: string; licenseText: string }
/** Generated at build time by apps/desktop/scripts/third-party-notices.ts; loaded on demand (~350 KB). */
const loadNotices = async (): Promise<Notice[]> => (await import('@idx/desktop/notices')).default.packages;

/** The app's own licence (repo-root LICENSE; proprietary, not open source), bundled as text and loaded on demand. */
export const loadAppLicence = async (): Promise<string> => (await import('../../../../LICENSE?raw')).default;

/** Settings ▸ About ▸ licence row: the licence id and copyright, with the full text one click away. */
function AppLicence() {
  const [open, setOpen] = useState(false);
  const text = useAsync(() => (open ? loadAppLicence() : Promise.resolve('')), [open]);
  return (
    <>
      <Row label="Licence" description={`${productName()} is proprietary software, private beta use only. ${ABOUT.copyright}. ${ABOUT.licence.name}.`} compact>
        <div className="flex items-center gap-2">
          <Badge>{ABOUT.licence.spdx}</Badge>
          <Button size="sm" variant="outline" aria-expanded={open} aria-label={open ? 'Hide licence text' : 'View licence text'} onClick={() => setOpen(!open)}>
            {open ? 'Hide' : 'View'}
          </Button>
        </div>
      </Row>
      {open ? (
        <div className="px-4 pb-3">
          <pre data-testid="app-licence-text" className="max-h-licence-text-max overflow-auto whitespace-pre-wrap rounded-md bg-muted p-2 font-mono text-2xs text-muted-foreground">
            {text.data ?? '…'}
          </pre>
        </div>
      ) : null}
    </>
  );
}

async function openRuntimeLicences() {
  if (!(await preload().openRuntimeLicences())) {
    toast({ title: 'Chromium and Node.js licences are not included in this build', description: 'Packaged builds ship them inside the app.', tone: 'warning' });
  }
}

/** Settings ▸ About: version and build, the terms-page wording, links, notices. App menu ▸ About opens it. */
export function About() {
  const client = useClient();
  const actions = useActions();
  const host = useAsync(() => client.call('host.version', {}), []);
  // the real status first (e.g. an update already downloaded), then live changes.
  const status = useUpdateStatus();
  const open = (url: string) => void preload().openExternal(url);
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <Row label={productName()} description={BUILD_COMMIT ? undefined : ABOUT.devBuildLabel}>
          <div className="flex flex-col items-end">
            <span className="text-sm tabular-nums">{preload().appVersion}</span>
            <span data-testid="build-id" className="font-mono text-2xs text-muted-foreground">{BUILD_COMMIT ? `${ABOUT.buildLabel} ${BUILD_COMMIT}` : ABOUT.devBuildLabel}</span>
          </div>
        </Row>
        <Row label="Host"><span className="text-sm tabular-nums">{host.data?.version ?? '…'}</span></Row>
        <Row label="Updates" description={
          status.state === 'ready' ? `Version ${status.version} is ready.` :
          status.state === 'available' || status.state === 'downloading' ? `Downloading ${status.version || 'update'}…` :
          status.state === 'error' ? status.message : status.state === 'none' ? "You're up to date." : undefined}>
          {status.state === 'ready'
            ? <Button size="sm" onClick={() => void preload().update.install()}>Restart to update</Button>
            : <Button size="sm" variant="outline" disabled={status.state === 'checking'} onClick={() => void preload().update.check()}>Check for updates</Button>}
        </Row>
      </Card>
      <Card>
        <div className="flex flex-col gap-2 px-4 py-3 text-sm">
          <p>{ABOUT.bringYourOwn}</p>
          <p>{ABOUT.gemini}</p>
          <p className="text-xs text-muted-foreground">{ABOUT.independence}</p>
        </div>
      </Card>
      <Card>
        <Row label="Website" compact>
          <Button size="sm" variant="outline" aria-label="Open website" onClick={() => open(ABOUT.siteUrl)}>Open<ExternalLink aria-hidden /></Button>
        </Row>
        <Row label="Terms of use" compact>
          <Button size="sm" variant="outline" aria-label="Open terms of use" onClick={() => open(ABOUT.termsUrl)}>Open<ExternalLink aria-hidden /></Button>
        </Row>
        <Row label="Privacy" compact>
          <Button size="sm" variant="outline" aria-label="Open privacy policy" onClick={() => open(ABOUT.privacyUrl)}>Open<ExternalLink aria-hidden /></Button>
        </Row>
        <Row label="Feedback and bugs" compact>
          <Button size="sm" variant="outline" aria-label="Report an issue" onClick={() => open(ABOUT.issuesUrl)}>Report an issue<ExternalLink aria-hidden /></Button>
        </Row>
        <AppLicence />
        <Row label="Third-party notices" description="Third-party packages bundled in the app, with their licences." compact>
          <Button size="sm" variant="outline" aria-label="View third-party notices" onClick={() => actions.openSettings('notices')}>View</Button>
        </Row>
        <Row label="Chromium and Node.js" description="Licences of the Electron runtime." compact>
          <Button size="sm" variant="outline" aria-label="Open Chromium and Node.js licences" onClick={() => void openRuntimeLicences()}>Open</Button>
        </Row>
      </Card>
    </div>
  );
}

function NoticeRow({ n }: { n: Notice }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="border-b border-border last:border-b-0">
      <details onToggle={(e) => setOpen(e.currentTarget.open)}>
        <summary className="flex min-h-row-slim cursor-pointer items-center gap-2 px-4 py-1.5 text-sm hover:bg-hover">
          <span className="min-w-0 flex-1 truncate">{n.name}</span>
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{n.version}</span>
          <Badge tone={n.license === 'Proprietary' ? 'warning' : 'neutral'}>{n.license}</Badge>
        </summary>
        {open ? (
          <div className="flex flex-col gap-2 px-4 pb-3">
            {n.repository ? (
              <div className="flex items-center gap-1 text-xs text-muted-foreground">
                <span className="min-w-0 truncate">{n.repository}</span>
                <IconButton size="xs" label={`Open source of ${n.name}`} onClick={() => void preload().openExternal(n.repository)}><ExternalLink /></IconButton>
              </div>
            ) : null}
            <pre className="max-h-licence-text-max overflow-auto whitespace-pre-wrap rounded-md bg-muted p-2 font-mono text-2xs text-muted-foreground">{n.licenseText || `Licensed under ${n.license}; the package ships no licence file.`}</pre>
          </div>
        ) : null}
      </details>
    </li>
  );
}

/** Settings ▸ About ▸ Third-party notices: the build-time list, filtered by name or licence. */
export function Notices() {
  const actions = useActions();
  const notices = useAsync(loadNotices, []);
  const [query, setQuery] = useState('');
  const all = notices.data ?? [];
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? all.filter((n) => n.name.toLowerCase().includes(q) || n.license.toLowerCase().includes(q)) : all;
  }, [all, query]);
  return (
    <div className="flex flex-col gap-3">
      <div>
        <Button size="sm" variant="ghost" aria-label="Back to About" onClick={() => actions.openSettings('about')}><ArrowLeft aria-hidden />About</Button>
      </div>
      <p className="text-sm text-muted-foreground">{productName()} includes these packages. Each is used under the licence shown; expand a row for its notice.</p>
      <div className="flex items-center gap-3">
        <Input type="search" aria-label="Filter notices" placeholder="Filter by package or licence" value={query} onChange={(e) => setQuery(e.target.value)} />
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
          {shown.length === all.length ? `${all.length} packages` : `${shown.length} of ${all.length} packages`}
        </span>
      </div>
      <AsyncBoundary status={notices.status} error={notices.error} isEmpty={shown.length === 0} onRetry={notices.retry}
        errorTitle="Notices didn't load" skeleton={<SkeletonList rows={4} label="Loading notices" />}
        empty={<EmptyState compact icon={PackageOpen} title="No package matches" description="Try a package name or a licence such as MIT." />}>
        <Card>
          <ul aria-label="Third-party packages">{shown.map((n) => <NoticeRow key={`${n.name}@${n.version}`} n={n} />)}</ul>
        </Card>
      </AsyncBoundary>
    </div>
  );
}
