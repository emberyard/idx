import { useCallback, useEffect, useRef, useState } from 'react';
import { ANNOTATE, annotationPageKey, formatAnnotation, type AnnotationKind } from '#config';
import type { AnnotatePick, BrowserTab } from '../host/preload';
import { preload } from '../host/preload';
import type { Annotation } from '../host/rpc';
import { useActions, useClient } from '../store/context';
import { toast } from '../ui';
import { useCatchUp } from '../store/resync';

export interface AnnotateState {
  /** The mode is on: the page shows a highlight and a click picks. */
  on: boolean;
  pick: AnnotatePick | null;
  kind: AnnotationKind;
  note: string;
  busy: boolean;
  comments: Annotation[];
  listOpen: boolean;
}

/**
 * ticket 516: Annotate for one Browser tab. While the mode is on the panel asks the page for a pick every `ANNOTATE.limits.pollMs`; a pick
 * freezes the highlight until the person sends it, saves it or cancels. Sending adds Markdown (the same text for every CLI) and a cropped
 * screenshot to the next message and NEVER sends by itself; a comment is saved for the page address and can be resolved later.
 */
export function useAnnotate(projectId: string, tab: BrowserTab | null, enabled: boolean) {
  const api = preload().browser;
  const client = useClient();
  const actions = useActions();
  const [on, setOn] = useState(false);
  const [pick, setPick] = useState<AnnotatePick | null>(null);
  const [kind, setKind] = useState<AnnotationKind>('ask');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [comments, setComments] = useState<Annotation[]>([]);
  const [listOpen, setListOpen] = useState(false);
  const tabId = tab?.id ?? null;
  const url = tab?.url ?? '';
  const pageKey = annotationPageKey(url);
  const pageKeyRef = useRef(pageKey);
  pageKeyRef.current = pageKey;
  const pickRef = useRef<AnnotatePick | null>(null);
  pickRef.current = pick;

  const reload = useCallback(async () => {
    const mine = pageKey;
    if (!enabled || !mine) { setComments([]); return; }
    try {
      const rows = await client.call('annotate.list', { projectId, pageKey: mine });
      if (pageKeyRef.current === mine) setComments(rows);
    } catch { /* the list stays as it was */ }
  }, [client, enabled, pageKey, projectId]);
  useCatchUp('page-comments', reload);
  useEffect(() => { void reload(); }, [reload]);

  const cancelPick = useCallback(() => {
    setPick(null); setNote('');
    if (tabId) void api.annotate(tabId, 'resume').catch(() => {});
  }, [api, tabId]);

  // The mode follows the tab and the switch: it is off on another tab and when Labs turns Annotate off, and the page's overlay is removed.
  useEffect(() => {
    if (!on || !tabId || !enabled) return;
    let live = true;
    void api.annotate(tabId, 'start').catch(() => {});
    const timer = setInterval(() => {
      void api.annotate(tabId, 'take').then((r) => {
        if (!live) return;
        if (!r.alive) { setPick(null); void api.annotate(tabId, 'start').catch(() => {}); return; } // a new document replaced the page's script
        if (r.esc) { if (pickRef.current) cancelPick(); else setOn(false); return; }
        if (r.pick) setPick(r.pick);
      }).catch(() => {});
    }, ANNOTATE.limits.pollMs);
    return () => { live = false; clearInterval(timer); void api.annotate(tabId, 'stop').catch(() => {}); setPick(null); setNote(''); };
  }, [api, on, tabId, enabled, cancelPick]);
  useEffect(() => { if (!enabled || !pageKey) setOn(false); }, [enabled, pageKey]);

  const sendText = (a: { kind: AnnotationKind; note: string; url: string; title: string; target: PickTarget }, shot: string | null, quiet = false) => {
    actions.mentionInComposer(formatAnnotation({ ...a, hasScreenshot: !!shot }));
    if (shot) actions.attachToComposer([shot]);
    else if (!quiet) toast({ title: ANNOTATE.copy.shotFailed, tone: 'warning' });
  };

  const submit = async () => {
    if (!pick || !tab || busy) return;
    const mineKey = pageKey;
    const mineTab = tab.id;
    const sent = { kind, note: note.trim(), url: tab.url, title: tab.title, target: pick.target };
    const view = { ...pick.view, vw: pick.target.viewport.w };
    setBusy(true);
    try {
      if (kind === 'comment') {
        await client.call('annotate.add', { projectId, url: sent.url, title: sent.title, kind, note: sent.note, target: sent.target });
        if (pageKeyRef.current !== mineKey) return;
        toast({ title: ANNOTATE.copy.saved, tone: 'success' });
        await reload();
        if (pageKeyRef.current !== mineKey) return;
        setListOpen(true);
      } else {
        const shot = await api.annotateShot(mineTab, view).catch(() => null);
        if (pageKeyRef.current !== mineKey) return;
        sendText(sent, shot);
      }
      if (pageKeyRef.current === mineKey) cancelPick();
    } catch {
      if (pageKeyRef.current === mineKey) toast({ title: kind === 'comment' ? ANNOTATE.copy.saveFailed : ANNOTATE.copy.sentFailed, tone: 'warning' });
    } finally { setBusy(false); }
  };

  /** Send a saved comment to the chat again (text only: the page may have changed since, so there is no new screenshot to fail). */
  const resend = (c: Annotation) => sendText({ kind: c.kind, note: c.note, url: c.url, title: c.title, target: c.target }, null, true);
  const setResolved = async (c: Annotation, resolved: boolean) => {
    try { await client.call('annotate.resolve', { id: c.id, resolved }); await reload(); } catch { toast({ title: ANNOTATE.copy.saveFailed, tone: 'warning' }); }
  };
  const remove = async (c: Annotation) => {
    try { await client.call('annotate.remove', { id: c.id }); await reload(); } catch { toast({ title: ANNOTATE.copy.saveFailed, tone: 'warning' }); }
  };

  return {
    on, pick, kind, note, busy, comments, listOpen, pageKey,
    toggle: () => setOn((v) => !v), stop: () => setOn(false),
    setKind, setNote, submit, cancelPick, resend, setResolved, remove,
    toggleList: () => setListOpen((v) => !v), closeList: () => setListOpen(false),
  };
}
type PickTarget = AnnotatePick['target'];
