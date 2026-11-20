import { NEEDS_YOU, PROJECTS_PAGE, RENDERER } from '#config';
import { BookOpen, Bug, FlaskConical, GitCompare, ListChecks, type LucideIcon } from 'lucide-react';
import { useMemo } from 'react';
import { glyphOfRisk, worstRisk } from '../chat/risk';
import { cn } from '../lib/cn';
import { formatAge } from '../lib/format';
import { useNow } from '../lib/useNow';
import { useReadingWidth } from '../lib/readingWidth';
import { byUrgency } from '../inbox/inboxModel';
import { focusWaitingCardSoon } from '../app/regions';
import { type NeedsYouEntry, useNeedsYouList } from '../store/attention';
import { useActions, useIdx } from '../store/context';
import { useNewChatText } from '../store/newChatText';
import { homeTargetProject, isListedProject, placeOf, projectLabel, sessionLabel } from '../store/selectors';
import { PlaceIcon } from '../shell/PlaceIcon';
import { type GlyphKind, Row } from '../ui';
import { ChatMark } from '../sidebar/marks';
import { RecentChats } from './RecentChats';

/** The most "Needs you" rows the New chat page lists; the rest are one row that opens the Inbox. */
const NEEDS_MAX = 4;

/**
 * ticket 1259 (large display): what sits under the New chat box. On a big window the page is a composition, not one card in a field: the
 * greeting, the box, then what needs you (answerable from its chat) beside the recent chats. The two lists sit side by side when the box is wide
 * enough (a container query on this block) and stack on a laptop. It steps aside while the person types: the matching-chat suggestions take that place.
 */
export function NewChatDeck({ starters = true }: { starters?: boolean }) {
  const width = useReadingWidth();
  const typing = useNewChatText((t) => t.text.trim() !== '');
  const all = useNeedsYouList();
  const needs = useMemo(() => byUrgency(all), [all]);
  const hasRecent = useIdx((s) => Object.values(s.sessions).some((x) => !x.archived && s.projects[x.projectId] && !s.projects[x.projectId]!.archived));
  const places = useIdx((s) => starters && Object.values(s.projects).filter(isListedProject).length > 1);
  if (typing || (needs.length === 0 && !hasRecent && !starters)) return null;
  const left = needs.length > 0 || starters;
  const both = left && (hasRecent || places);
  return (
    <div data-new-chat-deck data-deck-columns={both ? 2 : 1} className={cn('@container mx-auto w-full px-gutter pt-8', width)}>
      <div className={cn('grid grid-cols-1 gap-x-10 gap-y-6', both && '@3xl:grid-cols-2')}>
        {left ? (
          <div className="flex min-w-0 flex-col gap-6">
            {needs.length > 0 ? <NeedsList items={needs} /> : null}
            {starters ? <Starters /> : null}
          </div>
        ) : null}
        {/* Alone on a wide box, the recent rows fill two columns instead of one long thin list. */}
        {hasRecent || places ? (
          <div className="flex min-w-0 flex-col gap-6">
            {hasRecent ? <RecentChats bare columns={!both} /> : null}
            {places ? <StartIn /> : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

const STARTER_ICON: Record<(typeof PROJECTS_PAGE.starters)[number]['id'], LucideIcon> = { bug: Bug, review: GitCompare, plan: ListChecks, explain: BookOpen, test: FlaskConical };

/** Quiet task starters: a click puts a sentence in the message box (focused) to finish and send; nothing is sent by itself. */
function Starters() {
  const actions = useActions();
  return (
    <section aria-label={PROJECTS_PAGE.startersHeading} data-deck-starters className="flex min-w-0 flex-col gap-1">
      <h3 className="px-2 group-label">{PROJECTS_PAGE.startersHeading}</h3>
      <ul className="flex flex-col">
        {PROJECTS_PAGE.starters.map((x) => {
          const Icon = STARTER_ICON[x.id];
          return (
            <li key={x.id}>
              <Row variant="list" size="md" title={x.label} leading={<Icon aria-hidden />} onClick={() => actions.mentionInComposer(x.text)}
                controlProps={{ 'data-starter': x.id, 'aria-label': `${x.label}: ${PROJECTS_PAGE.starterHint}`, className: 'min-h-9' }} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** The folders the person works in most recently, other than the one the box is on: a click moves the new chat there (nothing is created). */
function StartIn() {
  const actions = useActions();
  const target = useIdx((s) => homeTargetProject(s));
  const projects = useIdx((s) => s.projects);
  const list = useMemo(() => Object.values(projects).filter((p) => isListedProject(p) && p.id !== target)
    .sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0)).slice(0, PROJECTS_PAGE.startInMax), [projects, target]);
  if (list.length === 0) return null;
  return (
    <section aria-label={PROJECTS_PAGE.startInHeading} data-deck-places className="flex min-w-0 flex-col gap-1">
      <h3 className="px-2 group-label">{PROJECTS_PAGE.startInHeading}</h3>
      <ul className="flex flex-col">
        {list.map((p) => (
          <li key={p.id}>
            <Row variant="list" size="md" title={projectLabel(p)} leading={<PlaceIcon project={p} />} onClick={() => actions.placeNewChat(p.id)}
              meta={<span className="max-w-64 truncate text-subtle-foreground" title={p.path}>{p.path}</span>}
              controlProps={{ 'data-deck-place': p.id, 'aria-label': PROJECTS_PAGE.startInOpen(projectLabel(p)), className: 'min-h-9' }} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function NeedsList({ items }: { items: NeedsYouEntry[] }) {
  const actions = useActions();
  const projects = useIdx((s) => s.projects);
  const now = useNow(RENDERER.ageTickMs);
  const shown = items.slice(0, NEEDS_MAX);
  const more = items.length - shown.length;
  const open = (a: NeedsYouEntry) => { void actions.openChat(a.projectId, a.sessionId); if (a.waiting.cause === 'permission') focusWaitingCardSoon(); };
  return (
    <section aria-label={NEEDS_YOU.label} data-deck-needs className="flex min-w-0 flex-col gap-1">
      <h3 className="flex items-center gap-1.5 px-2 group-label">
        <span aria-hidden className="size-1.5 rounded-full bg-attn" />{NEEDS_YOU.label}<span className="tabular-nums text-muted-foreground">{items.length}</span>
      </h3>
      <ul className="flex flex-col">
        {shown.map((a) => {
          const title = sessionLabel(a.session);
          const worst = a.waiting.cause === 'permission' ? worstRisk(a.waiting.requests) : null;
          const raw: GlyphKind = worst ? glyphOfRisk(worst) : a.waiting.cause === 'permission' ? 'approval' : a.waiting.cause === 'question' ? 'input' : 'error';
          const kind: GlyphKind = raw.startsWith('approval') ? 'approval' : raw;
          const what = a.waiting.attention?.summary ?? NEEDS_YOU.cause[a.waiting.cause];
          const place = placeOf(projects[a.projectId]);
          const age = formatAge(now - a.since);
          return (
            <li key={a.sessionId}>
              <Row variant="list" size="lg" title={title} description={`${what} · ${place}`} onClick={() => open(a)}
                leading={<ChatMark kind={kind} label={NEEDS_YOU.cause[a.waiting.cause]} />}
                meta={<span className="text-subtle-foreground">{age}</span>}
                controlProps={{ 'aria-label': `${title}. ${what}, ${place}, ${age}`, 'data-deck-need': a.sessionId }} />
            </li>
          );
        })}
        {more > 0 ? (
          <li>
            <Row variant="list" size="md" title={PROJECTS_PAGE.deckMore(more)} onClick={() => actions.openHome()} controlProps={{ 'data-deck-more': '' }} />
          </li>
        ) : null}
      </ul>
    </section>
  );
}
