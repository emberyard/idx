import { ACTION_COPY, CHAT_STOP, FOLDS, PRODUCT_NAME, SHORTCUT_GUIDE, SHORTCUT_GUIDE_GROUPS, SHORTCUT_LEARNING, MAC_SYSTEM_SHORTCUTS, SHORTCUTS, type ShortcutGuideGroup, type ShortcutId, shortcutCollisions, shortcutsInGuideGroup } from '#config';
import { useMemo, useState } from 'react';
import { cn } from '../lib/cn';
import { formatShortcut } from '../lib/format';
import { Check } from 'lucide-react';
import { Button, Card, Dialog, Input, Kbd, Tabs, toast } from '../ui';
import { useClosingHelp } from '../chat/stopChat';
import { useShortcutsGuide } from './guideStore';
import { learnNext } from './hintEngine';
import { muteShortcut } from './hints';
import { useLearn } from './learnStore';
import { runShortcut } from './shortcuts';
import { loadNotes, notesAsText, saveNote, type ShortcutNotes } from './notes';

const C = SHORTCUT_LEARNING.copy;
type Kind = 'all' | 'standard' | 'idx';
const GROUPS = Object.keys(SHORTCUT_GUIDE_GROUPS) as ShortcutGuideGroup[];
type Row = (typeof SHORTCUTS)[number];

/** A row matches when every word of the query is in its label, group name or key glyphs (⌘⇧D, "cmd shift d"). */
export function matchesGuide(s: Row, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (q === '') return true;
  const hay = [s.label, SHORTCUT_GUIDE_GROUPS[SHORTCUT_GUIDE[s.id].group].label, ...s.keys.map((k) => formatShortcut(k)), ...s.keys.map((k) => k.replace(/mod/g, 'cmd command'))].join(' ').toLowerCase();
  return q.split(/\s+/).every((w) => hay.includes(w));
}

function RowView({ s, notes, onNotes }: { s: Row; notes: ShortcutNotes; onNotes: (n: ShortcutNotes) => void }) {
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState('');
  const note = notes[s.id];
  const collisions = shortcutCollisions(s.id);
  const learn = useLearn((l) => l.state);
  const learned = learn.learned[s.id] === true;
  const muted = learn.muted[s.id] === true;
  const clicked = learn.clicks[s.id] ?? 0;
  const begin = (prefill: string) => { setText(note?.note ?? prefill); setEditing(true); };
  const commit = () => { onNotes(saveNote(s.id, text)); setEditing(false); };
  return (
    <li data-reveal-group="" data-shortcut={s.id} className="group/row flex flex-col gap-1 border-b border-border px-4 py-1.5 last:border-b-0">
      <div className="flex items-center gap-3">
        <span className="min-w-0 flex-1 text-sm">{s.label}</span>
        {/* ticket 638 (audit F13): no per-row "Mac" mark: the "Standard on a Mac" filter already sorts them. */}
        {learned ? <span data-testid="learned" className="inline-flex items-center gap-0.5 text-xs text-success-foreground"><Check aria-hidden className="size-icon-sm" />{C.learned}</span> : null}
        {learned && !muted && (learn.since[s.id] ?? 0) > 0 ? <span data-testid="still-clicking" className="text-xs text-muted-foreground">{C.stillClicking(learn.since[s.id] ?? 0)}</span> : null}
        {muted ? <span data-testid="muted" className="text-xs text-muted-foreground">{C.muted}</span> : null}
        {muted || clicked > 0 ? <Button size="sm" variant="quiet" onClick={() => muteShortcut(s.id, !muted)}>{muted ? C.unmute : C.mute}</Button> : null}
        <span role="group" aria-label={`${s.label} keys`} className="flex shrink-0 items-center gap-1">{s.keys.map((k) => <Kbd key={k} keys={k} />)}</span>
        {/* ticket 638 (audit F13): "Feels wrong" shows on the row's hover or keyboard focus only (it stays in the tab order); a row with a note or an open editor keeps it. */}
        <Button size="sm" variant="quiet" aria-expanded={editing} data-feels-wrong onClick={() => (editing ? setEditing(false) : begin(''))}
          data-reveal="" data-shown={note || editing ? '' : undefined}>{note ? 'Edit note' : C.feelsWrong}</Button>
      </div>
      {collisions.length > 0 ? (
        <p data-testid="collision" className="flex items-center gap-2 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1">Same key as: {collisions.join('; ')}</span>
          <Button size="sm" variant="quiet" onClick={() => begin(`Conflict with ${collisions.join('; ')}. `)}>{C.reportConflict}</Button>
        </p>
      ) : null}
      {note && !editing ? <p data-testid="note" className="text-xs text-muted-foreground">Note: {note.note}</p> : null}
      {editing ? (
        <div className="flex items-center gap-2">
          <Input autoFocus value={text} maxLength={SHORTCUT_LEARNING.noteMaxChars} aria-label={`Note about ${s.label}`} placeholder={C.notePlaceholder}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } }} />
          <Button size="sm" onClick={commit}>{C.saveNote}</Button>
          {note ? <Button size="sm" variant="quiet" onClick={() => { onNotes(saveNote(s.id, '')); setEditing(false); }}>{C.removeNote}</Button> : null}
        </div>
      ) : null}
    </li>
  );
}

/** Help ▸ Keyboard Shortcuts, ⌘/ and ⌘K: every key, by area, searchable, with a quiet way to say "this feels wrong". */
function LearnNext({ onTry }: { onTry: (id: ShortcutId) => void }) {
  const state = useLearn((l) => l.state);
  const learned = learnNext(state);
  // ticket 2005: with nothing clicked yet, the few that matter; 0 clicks draws no count.
  const rows = learned.length > 0 ? learned : SHORTCUT_LEARNING.essentials.filter((id) => !state.learned[id as ShortcutId] && !state.muted[id as ShortcutId]).map((id) => ({ id: id as ShortcutId, clicks: 0 }));
  const title = learned.length > 0 ? C.learnNextTitle : C.startTitle;
  return (
    <section aria-label={title} data-testid="learn-next" className="flex flex-col gap-1">
      <h3 className="px-4 group-label text-muted-foreground">{title}{learned.length > 0 ? <span className="font-normal text-muted-foreground"> · {C.learnNextBlurb}</span> : null}</h3>
        <Card padded={false} className="mx-4 overflow-hidden"><ul>
          {rows.map(({ id, clicks }) => {
            const info = SHORTCUTS.find((x) => x.id === id);
            if (!info) return null;
            return (
              <li key={id} data-learn={id} className="flex items-center gap-3 border-b border-border px-4 py-1.5 last:border-b-0">
                <span className="min-w-0 flex-1 text-sm">{info.label} {clicks > 0 ? <span className="text-xs text-muted-foreground">· {C.clickedTimes(clicks)}</span> : null}</span>
                <span role="group" aria-label={`${info.label} keys`} className="flex shrink-0 items-center gap-1">{info.keys.map((k) => <Kbd key={k} keys={k} />)}</span>
                <Button size="sm" variant="secondary" onClick={() => onTry(id)}>{C.tryIt}</Button>
              </li>
            );
          })}
        </ul></Card>
    </section>
  );
}

export function ShortcutsGuide() {
  const open = useShortcutsGuide((s) => s.open);
  const focus = useShortcutsGuide((s) => s.focus);
  const setOpen = useShortcutsGuide((s) => s.setOpen);
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<Kind>('all');
  const [notes, setNotes] = useState<ShortcutNotes>(loadNotes);
  const order = useMemo(() => (focus ? [focus, ...GROUPS.filter((g) => g !== focus)] : GROUPS), [focus]);
  const sections = order.map((g) => ({
    g,
    rows: shortcutsInGuideGroup(g).filter((s) => matchesGuide(s, query) && (kind === 'all' || (kind === 'standard') === (SHORTCUT_GUIDE[s.id].standard === true))),
  })).filter((x) => x.rows.length > 0);
  const tryIt = (id: ShortcutId) => {
    setOpen(false);
    // After the dialog has closed, so the action lands on the app, not on the guide.
    window.setTimeout(() => { if (!runShortcut(id)) toast({ title: C.tip(SHORTCUTS.find((x) => x.id === id)?.label ?? '', formatShortcut(SHORTCUTS.find((x) => x.id === id)?.keys[0] ?? '')) }); }, 0);
  };
  const noteCount = Object.keys(notes).length;
  const copy = () => {
    void navigator.clipboard.writeText(notesAsText(loadNotes())).then(() => toast({ title: C.copiedNotes }), () => toast({ title: 'Could not copy', tone: 'error' }));
  };
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o) { setQuery(''); setKind('all'); } }} title={C.title} placement="top" className="max-w-browser"
      {...(focus ? { description: C.focusNote(SHORTCUT_GUIDE_GROUPS[focus].label) } : {})}>
      <div className="flex min-h-0 flex-col gap-3 pb-4 pt-3">
        <div className="flex items-center gap-2 px-4">
          <Input autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder={C.search} aria-label={C.search} className="flex-1" />
        </div>
        <div className="flex items-center gap-2 px-4">
          <Tabs label="Show" value={kind} onValueChange={setKind}
            items={[{ value: 'all', label: 'All' }, { value: 'standard', label: C.standardTitle }, { value: 'idx', label: C.idxTitle }]} />
        </div>
        {query.trim() === '' && kind === 'all' ? <LearnNext onTry={tryIt} /> : null}
        {sections.map(({ g, rows }) => (
          <section key={g} aria-label={SHORTCUT_GUIDE_GROUPS[g].label} data-group={g} className="flex flex-col gap-1">
            <h3 className="px-4 group-label text-muted-foreground">{SHORTCUT_GUIDE_GROUPS[g].label} <span className="font-normal text-muted-foreground">· {SHORTCUT_GUIDE_GROUPS[g].blurb}</span></h3>
            <Card padded={false} className="mx-4 overflow-hidden"><ul>{rows.map((s) => <RowView key={s.id} s={s} notes={notes} onNotes={setNotes} />)}</ul></Card>
          </section>
        ))}
        {sections.length === 0 ? <p className="px-4 text-sm text-muted-foreground">{ACTION_COPY.noMatch('shortcuts', query)}</p> : null}
        {query.trim() === '' && kind !== 'standard' ? (
          <div className="flex items-center gap-2 px-4">
            <p data-testid="guide-stop-line" className="min-w-0 flex-1 text-xs text-muted-foreground">{CHAT_STOP.copy.guideLine}</p>
            <Button size="sm" variant="secondary" className="shrink-0" onClick={() => { setOpen(false); window.setTimeout(() => useClosingHelp.getState().show(), 0); }}>{CHAT_STOP.closing.menu}</Button>
          </div>
        ) : null}
        {kind !== 'standard' && query.trim() === '' ? (
          <section aria-label={FOLDS.listKeys.title} data-testid="guide-list-keys" className="flex flex-col gap-1">
            <h3 className="px-4 group-label text-muted-foreground">{FOLDS.listKeys.title} <span className="font-normal text-muted-foreground">· {FOLDS.listKeys.blurb}</span></h3>
            <Card padded={false} className="mx-4 overflow-hidden"><ul>
              {FOLDS.listKeys.rows.map((r) => (
                <li key={r.label} className="flex items-center gap-3 border-b border-border px-4 py-1.5 last:border-b-0">
                  <span className="min-w-0 flex-1 text-sm">{r.label}</span>
                  <span className="flex shrink-0 items-center gap-1">{r.keys.map((k) => <Kbd key={k} keys={k} />)}</span>
                </li>
              ))}
            </ul></Card>
          </section>
        ) : null}
        {kind !== 'idx' && query.trim() === '' ? (
          <section aria-label="Handled by macOS" className="flex flex-col gap-1">
            <h3 className="px-4 group-label text-muted-foreground">Handled by macOS <span className="font-normal text-muted-foreground">· work in {PRODUCT_NAME} as in every Mac app</span></h3>
            <Card padded={false} className="mx-4 overflow-hidden"><ul>
              {MAC_SYSTEM_SHORTCUTS.filter((m) => m.handled).map((m) => (
                <li key={m.keys} className="flex items-center gap-3 border-b border-border px-4 py-1.5 last:border-b-0">
                  <span className="flex-1 text-sm">{m.label}</span><Kbd keys={m.keys} />
                </li>
              ))}
            </ul></Card>
          </section>
        ) : null}
        <div className="flex items-center gap-2 px-4">
          <p className="flex-1 text-xs text-muted-foreground">{noteCount === 0 ? C.noNotes : `${noteCount} note${noteCount === 1 ? '' : 's'} saved on this Mac`}</p>
          <Button size="sm" variant="secondary" disabled={noteCount === 0} onClick={copy}>{C.copyNotes}</Button>
        </div>
      </div>
    </Dialog>
  );
}

export type { ShortcutId };
