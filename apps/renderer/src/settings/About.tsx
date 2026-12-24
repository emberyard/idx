import { ABOUT, appIdentity, FOLDS, GUIDE, UPDATE_UI } from '#config';
import { openInAppGuide } from '../guide/guideStore';
import { useGuideOn } from '../store/labs';
import { nightlyFlavor } from '../lib/devMarker';
import { productName } from '../lib/productName';
import { ArrowLeft, ExternalLink, PackageOpen, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { preload } from '../host/preload';
import { openLink } from '../links/openLink';
import { useAsync } from '../lib/useAsync';
import { useActions } from '../store/context';
import { AsyncBoundary, Badge, Button, EmptyState, FoldAllTextButton, FoldChevron, FoldHeader, IconButton, Input, SkeletonList, toast, type FoldMemory, useFold, useFoldGroup } from '../ui';
import { Card } from './parts';
import { AdvancedFold, Section, Sections, SettingRow } from './row';
import { ReportDetails, ReportProblem } from './LookExtras';
import { useUpdateStatus } from '../shell/UpdatePill';
import { UpdateControls } from '../shell/UpdateControls';
import { checkFailure, describeUpdate } from '../shell/updateText';
import { WhatsNewList } from '../shell/WhatsNew';
import { PreviousVersion } from './PreviousVersion';
import { NightlyChannel } from './NightlyChannel';

/** Set by the renderer build from `git rev-parse --short HEAD` (vite.config.ts); empty in a tree without git. */
const BUILD_COMMIT: string = import.meta.env.VITE_BUILD_COMMIT ?? '';

interface Notice { name: string; version: string; license: string; repository: string; licenseText: string }
/** Generated at build time by apps/desktop/scripts/third-party-notices.ts; loaded on demand (~350 KB). */
const loadNotices = async (): Promise<Notice[]> => (await import('@idx/desktop/notices')).default.packages;

/** The app's own licence (repo-root LICENSE, MIT), bundled as text and loaded on demand. */
export const loadAppLicence = async (): Promise<string> => (await import('../../../../LICENSE?raw')).default;

/** Settings ▸ About ▸ Licence: the licence id and copyright, with the full text one click away. */
function AppLicence() {
  // ticket 251: the licence text is a fold on the one primitive (it was a View / Hide button), loaded when first opened.
  const [memo, setMemo] = useState<boolean | undefined>(undefined);
  const open = memo === true;
  const text = useAsync(() => (open ? loadAppLicence() : Promise.resolve('')), [open]);
  const fold = useFold('app-licence', false, { memory: { value: memo, set: setMemo } });
  return (
    <>
      <SettingRow label={ABOUT.page.licenceLabel} help={ABOUT.page.licenceHelp} more={ABOUT.page.licenceMore(productName(), ABOUT.copyright, ABOUT.licence.name)}>
        <Badge>{ABOUT.licence.spdx}</Badge>
      </SettingRow>
      <div className="px-4 pb-2">
        <FoldHeader fold={fold} className="min-h-control-sm text-muted-foreground hover:text-foreground">
          <FoldChevron open={fold.open} />
          <span>{ABOUT.page.licenceText}</span>
        </FoldHeader>
        {fold.open ? (
          <pre {...fold.panelProps} data-testid="app-licence-text" className="ml-6 max-h-licence-text-max overflow-auto whitespace-pre-wrap rounded-md bg-muted p-2 type-code text-muted-foreground">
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

/** A link row: one button that opens a web page. */
function LinkRow({ label, button, aria, url }: { label: string; button: string; aria: string; url: string }) {
  return (
    <SettingRow label={label}>
      <Button size="sm" variant="secondary" aria-label={aria} onClick={() => void openLink(url)}>{button}<ExternalLink aria-hidden /></Button>
    </SettingRow>
  );
}

/**
 * Settings ▸ About (ticket 1165): Version and updates · Install previous version · Links · Licence · Third-party notices. App menu ▸ About opens it. The background
 * service's version is on Diagnostics ▸ Versions.
 */
export function About() {
  const actions = useActions();
  const guideOn = useGuideOn();
  // the real status first (e.g. an update already downloaded), then live changes.
  const status = useUpdateStatus();
  // ticket 395: a failed update check is a quiet note here (dismissible until the next failure), never in the sidebar.
  const failure = checkFailure(status);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const note = failure !== undefined && dismissed !== failure.key;
  const failed = failure !== undefined;
  useEffect(() => { if (!failed) setDismissed(null); }, [failed]);
  const P = ABOUT.page;
  // ticket 1113: Nightly updates through its own script (Nightly section), not the release feed, so the feed rows are left out.
  const nightly = nightlyFlavor();
  return (
    <Sections>
      {nightly ? <NightlyChannel /> : null}
      <Section name={P.sections.version}>
        <SettingRow label={productName()} help={BUILD_COMMIT ? undefined : ABOUT.devBuildLabel}>
          <div className="flex items-center gap-2">
            <span className="type-ui tabular-nums">{preload().appVersion}</span>
            {BUILD_COMMIT ? (
              <Button size="sm" variant="secondary" data-testid="build-id" onClick={() => void navigator.clipboard.writeText(BUILD_COMMIT).then(() => toast({ title: ABOUT.buildCopied }), () => toast({ title: ABOUT.copyFailed, tone: 'error' }))}>{ABOUT.copyBuild}</Button>
            ) : <span data-testid="build-id" className="type-meta text-muted-foreground">{ABOUT.devBuildLabel}</span>}
          </div>
        </SettingRow>
        {nightlyFlavor() ? <SettingRow label={P.chatsLabel} help={P.chatsHelp}><span className="font-mono type-ui text-muted-foreground">{appIdentity('nightly').dataDirName}</span></SettingRow> : null}
        {nightly ? null : (
          <SettingRow label={P.updatesLabel} help={failure ? undefined : describeUpdate(status).text}>
            {note ? null : <UpdateControls status={status} withCheck />}
          </SettingRow>
        )}
        {note && !nightly ? <UpdateCheckNote failure={failure!} onDismiss={() => setDismissed(failure!.key)} /> : null}
      </Section>
      <AdvancedFold>
      <WhatsNewList version={preload().appVersion} />
      {nightly ? null : <Section name={P.sections.previous}><PreviousVersion /></Section>}
      <Section name={P.sections.links} more={<><span className="block">{ABOUT.bringYourOwn}</span><span className="mt-1 block">{ABOUT.gemini}</span><span className="mt-1 block">{ABOUT.independence}</span></>}>
        {guideOn ? (
          <SettingRow label={GUIDE.settingsRow} help={GUIDE.settingsHint}>
            <Button size="sm" variant="secondary" aria-label={GUIDE.settingsRow} onClick={() => openInAppGuide()}>{GUIDE.title}</Button>
          </SettingRow>
        ) : null}
        <LinkRow label={P.website} button="Open" aria="Open website" url={ABOUT.siteUrl} />
        <LinkRow label={P.terms} button="Open" aria="Open terms of use" url={ABOUT.termsUrl} />
        <LinkRow label={P.privacy} button="Open" aria="Open privacy policy" url={ABOUT.privacyUrl} />
        <LinkRow label={P.feedback} button="Report an issue" aria="Report an issue" url={ABOUT.issuesUrl} />
      </Section>
      <Section name={P.sections.licence}><AppLicence /></Section>
      <Section name={P.sections.notices}>
        <SettingRow label={P.noticesLabel} help={P.noticesHelp}>
          <Button size="sm" variant="secondary" aria-label="View third-party notices" onClick={() => actions.openSettings('notices')}>View</Button>
        </SettingRow>
        <SettingRow label={P.runtimeLabel} help={P.runtimeHelp}>
          <Button size="sm" variant="secondary" aria-label="Open Chromium and Node.js licences" onClick={() => void openRuntimeLicences()}>Open</Button>
        </SettingRow>
      </Section>
      <ReportDetails />
      </AdvancedFold>
      <ReportProblem />
    </Sections>
  );
}

/** One third-party package: the one fold primitive (ticket 251); its state is kept by the list so Expand all can reach it. */
function NoticeRow({ n, memory }: { n: Notice; memory: FoldMemory }) {
  const fold = useFold(`${n.name}@${n.version}`, false, { memory });
  return (
    <li className="border-b border-border last:border-b-0">
      <FoldHeader fold={fold} className="min-h-row-slim px-4 py-1.5 state-fill">
        <FoldChevron open={fold.open} />
        <span className="min-w-0 flex-1 truncate">{n.name}</span>
        <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{n.version}</span>
        <Badge tone={'neutral'}>{n.license}</Badge>
      </FoldHeader>
      {fold.open ? (
        <div {...fold.panelProps} className="flex flex-col gap-2 px-4 pb-3 pl-11">
          {n.repository ? (
            <div className="flex items-center gap-1 text-xs text-muted-foreground">
              <span className="min-w-0 truncate">{n.repository}</span>
              <IconButton size="xs" label={`Open source of ${n.name}`} onClick={() => void openLink(n.repository)}><ExternalLink /></IconButton>
            </div>
          ) : null}
          <pre className="max-h-licence-text-max overflow-auto whitespace-pre-wrap rounded-md bg-muted p-2 type-code text-muted-foreground">{n.licenseText || `Licensed under ${n.license}; the package ships no licence file.`}</pre>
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
      <Button size="sm" variant="secondary" onClick={() => void preload().update.check()}>{UPDATE_UI.retry}</Button>
      <IconButton label={UPDATE_UI.dismissNote} size="xs" shape="round" variant="quiet" onClick={onDismiss}><X /></IconButton>
    </div>
  );
}
