import { ABOUT, appIdentity, FOLDS, GUIDE, UPDATE_UI } from '#config';
import { openInAppGuide } from '../guide/guideStore';
import { useGuideOn } from '../store/labs';
import { nightlyFlavor } from '../lib/devMarker';
import { productName } from '../lib/productName';
import { ArrowLeft, ExternalLink, PackageOpen, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { preload } from '../host/preload';
import { useAsync } from '../lib/useAsync';
import { useActions, useClient } from '../store/context';
import { cn } from '../lib/cn';
import { AsyncBoundary, Badge, Button, EmptyState, FOLD_HEADER, FoldAllTextButton, FoldChevron, type FoldMemory, IconButton, Input, SkeletonList, toast, useFold, useFoldGroup } from '../ui';
import { Card, Row } from './parts';
import { useUpdateStatus } from '../shell/UpdatePill';
import { UpdateControls } from '../shell/UpdateControls';
import { checkFailure, describeUpdate } from '../shell/updateText';
import { WhatsNewList } from '../shell/WhatsNew';
import { PreviousVersion } from './PreviousVersion';

/** Set by the renderer build from `git rev-parse --short HEAD` (vite.config.ts); empty in a tree without git. */
const BUILD_COMMIT: string = import.meta.env.VITE_BUILD_COMMIT ?? '';

interface Notice { name: string; version: string; license: string; repository: string; licenseText: string }
/** Generated at build time by apps/desktop/scripts/third-party-notices.ts; loaded on demand (~350 KB). */
const loadNotices = async (): Promise<Notice[]> => (await import('@idx/desktop/notices')).default.packages;

/** The app's own licence (repo-root LICENSE; proprietary, not open source), bundled as text and loaded on demand. */
export const loadAppLicence = async (): Promise<string> => (await import('../../../../LICENSE?raw')).default;

/** Settings ▸ About ▸ licence row: the licence id and copyright, with the full text one click away. */
function AppLicence() {
  // ticket 251: the licence text is a fold on the one primitive (it was a View / Hide button), loaded when first opened.
  const [memo, setMemo] = useState<boolean | undefined>(undefined);
  const open = memo === true;
  const text = useAsync(() => (open ? loadAppLicence() : Promise.resolve('')), [open]);
  const fold = useFold('app-licence', false, { memory: { value: memo, set: setMemo } });
  return (
    <>
      <Row label="Licence" description={`${productName()} is proprietary software, private beta use only. ${ABOUT.copyright}. ${ABOUT.licence.name}.`} compact>
        <Badge>{ABOUT.licence.spdx}</Badge>
      </Row>
      <div className="px-4 pb-2">
        <button {...fold.buttonProps} className={cn(FOLD_HEADER, 'min-h-control-sm text-muted-foreground hover:text-foreground')}>
          <FoldChevron open={fold.open} />
          <span>Licence text</span>
        </button>
        {fold.open ? (
          <pre {...fold.panelProps} data-testid="app-licence-text" className="ml-6 max-h-licence-text-max overflow-auto whitespace-pre-wrap rounded-md bg-muted p-2 font-mono text-2xs text-muted-foreground">
            {text.data ?? '…'}
          </pre>
        ) : null}
      </div>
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
  const guideOn = useGuideOn();
  const host = useAsync(() => client.call('host.version', {}), []);
  // the real status first (e.g. an update already downloaded), then live changes.
  const status = useUpdateStatus();
  const open = (url: string) => void preload().openExternal(url);
  // ticket 395: a failed update check is a quiet note here (dismissible until the next failure), never in the sidebar.
  const failure = checkFailure(status);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const note = failure !== undefined && dismissed !== failure.key;
  const failed = failure !== undefined;
  useEffect(() => { if (!failed) setDismissed(null); }, [failed]);
  return (
    <div className="flex flex-col gap-4">
      <Card>
        <Row label={productName()} description={BUILD_COMMIT ? undefined : ABOUT.devBuildLabel}>
          <div className="flex flex-col items-end">
            <span className="text-sm tabular-nums">{preload().appVersion}</span>
            <span data-testid="build-id" className="font-mono text-2xs text-muted-foreground">{BUILD_COMMIT ? `${ABOUT.buildLabel} ${BUILD_COMMIT}` : ABOUT.devBuildLabel}</span>
          </div>
        </Row>
        {nightlyFlavor() ? <Row label="Chats" description="Not the stable app, and not the dev app."><span className="font-mono text-sm text-muted-foreground">{appIdentity('nightly').dataDirName}</span></Row> : null}
        <Row label={ABOUT.serviceLabel}><span className="text-sm tabular-nums">{host.data?.version ?? '…'}</span></Row>
        <Row label="Updates" description={failure ? undefined : describeUpdate(status).text}>
          {note ? null : <UpdateControls status={status} withCheck />}
        </Row>
        {note ? <UpdateCheckNote failure={failure!} onDismiss={() => setDismissed(failure!.key)} /> : null}
        <PreviousVersion />
      </Card>
      <WhatsNewList version={preload().appVersion} />
      <Card>
        <div className="flex flex-col gap-2 px-4 py-3 text-sm">
          <p>{ABOUT.bringYourOwn}</p>
          <p>{ABOUT.gemini}</p>
          <p className="text-xs text-muted-foreground">{ABOUT.independence}</p>
        </div>
      </Card>
      <Card>
        {guideOn ? (
          <Row label={GUIDE.settingsRow} description={GUIDE.settingsHint} compact>
            <Button size="sm" variant="outline" aria-label={GUIDE.settingsRow} onClick={() => openInAppGuide()}>{GUIDE.title}</Button>
          </Row>
        ) : null}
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

/** One third-party package: the one fold primitive (ticket 251); its state is kept by the list so Expand all can reach it. */
function NoticeRow({ n, memory }: { n: Notice; memory: FoldMemory }) {
  const fold = useFold(`${n.name}@${n.version}`, false, { memory });
  return (
    <li className="border-b border-border last:border-b-0">
      <button {...fold.buttonProps} className={cn(FOLD_HEADER, 'min-h-row-slim px-4 py-1.5 hover:bg-hover')}>
        <FoldChevron open={fold.open} />
        <span className="min-w-0 flex-1 truncate">{n.name}</span>
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{n.version}</span>
        <Badge tone={n.license === 'Proprietary' ? 'warning' : 'neutral'}>{n.license}</Badge>
      </button>
      {fold.open ? (
        <div {...fold.panelProps} className="flex flex-col gap-2 px-4 pb-3 pl-11">
          {n.repository ? (
            <div className="flex items-center gap-1 text-xs text-muted-foreground">
              <span className="min-w-0 truncate">{n.repository}</span>
              <IconButton size="xs" label={`Open source of ${n.name}`} onClick={() => void preload().openExternal(n.repository)}><ExternalLink /></IconButton>
            </div>
          ) : null}
          <pre className="max-h-licence-text-max overflow-auto whitespace-pre-wrap rounded-md bg-muted p-2 font-mono text-2xs text-muted-foreground">{n.licenseText || `Licensed under ${n.license}; the package ships no licence file.`}</pre>
        </div>
      ) : null}
    </li>
  );
}

/** Settings ▸ About ▸ Third-party notices: the build-time list, filtered by name or licence. */
export function Notices() {
  const actions = useActions();
  const notices = useAsync(loadNotices, []);
  const [query, setQuery] = useState('');
  const group = useFoldGroup();
  const all = notices.data ?? [];
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? all.filter((n) => n.name.toLowerCase().includes(q) || n.license.toLowerCase().includes(q)) : all;
  }, [all, query]);
  const ids = shown.map((n) => `${n.name}@${n.version}`);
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
        {shown.length >= FOLDS.settingsMinRows ? (
          <div className="flex justify-end">
            <FoldAllTextButton allOpen={group.allOpen(ids)} onToggle={() => group.setAll(ids, !group.allOpen(ids))} expandLabel={FOLDS.copy.expandAll} collapseLabel={FOLDS.copy.collapseAll} />
          </div>
        ) : null}
        <Card>
          <ul aria-label="Third-party packages">{shown.map((n) => <NoticeRow key={`${n.name}@${n.version}`} n={n} memory={group.memoryFor(`${n.name}@${n.version}`)} />)}</ul>
        </Card>
      </AsyncBoundary>
    </div>
  );
}

/** ticket 395: muted, one line, with the last try, Retry and a small dismiss. Not an error colour: a network blip is not an error. */
function UpdateCheckNote({ failure, onDismiss }: { failure: NonNullable<ReturnType<typeof checkFailure>>; onDismiss: () => void }) {
  return (
    <div data-testid="update-check-note" role="status" className="flex items-center gap-2 border-t border-border px-4 py-2 text-xs text-muted-foreground">
      <p className="min-w-0 flex-1">{failure.text}{failure.at ? ` ${failure.at}` : ''}</p>
      <Button size="sm" variant="outline" onClick={() => void preload().update.check()}>{UPDATE_UI.retry}</Button>
      <IconButton label={UPDATE_UI.dismissNote} size="xs" shape="round" variant="ghost-muted" onClick={onDismiss}><X /></IconButton>
    </div>
  );
}
