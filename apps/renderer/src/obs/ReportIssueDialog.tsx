import { FileArchive } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { OBSERVABILITY } from '#config';
import { preload, type BundlePreview } from '../host/preload';
import { formatBytes } from '../lib/format';
import { productName } from '../lib/productName';
import { Button, Dialog, toast } from '../ui';
import { useReportDialog } from './obs';

/**
 * ticket 67 Help ▸ Report an Issue…: "what happened", then a preview of every file the zip will hold, then Save to
 * Downloads (revealed in Finder). Nothing is uploaded; the user sends the file themselves.
 */
export function ReportIssueDialog() {
  const open = useReportDialog((s) => s.open);
  const setOpen = useReportDialog((s) => s.setOpen);
  const [note, setNote] = useState('');
  const [preview, setPreview] = useState<BundlePreview | null>(null);
  const [shown, setShown] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const close = (o: boolean) => { setOpen(o); if (!o) { setPreview(null); setShown(null); setNote(''); } };
  useEffect(() => { if (!open) return; setPreview(null); }, [open]);

  const buildPreview = async () => {
    setBusy(true);
    try {
      const p = await preload().obs.bundlePreview(note);
      setPreview(p);
      setShown(p.files[0]?.name ?? null);
    } catch (e) {
      toast({ title: "Couldn't build the report", description: e instanceof Error ? e.message : String(e), tone: 'error' });
    } finally { setBusy(false); }
  };
  const save = async () => {
    setBusy(true);
    const r = await preload().obs.bundleSave(note).catch((e: unknown) => ({ ok: false as const, message: e instanceof Error ? e.message : String(e) }));
    setBusy(false);
    if (r.ok) {
      toast({ title: 'Report saved to Downloads', description: 'Shown in Finder. Nothing was uploaded; attach the zip where you report the issue.', tone: 'success' });
      close(false);
    } else toast({ title: "Report wasn't saved", description: r.message, tone: 'error' });
  };
  const file = preview?.files.find((f) => f.name === shown);

  return (
    <Dialog open={open} onOpenChange={close} title="Report an issue"
      description={`Builds a zip of ${productName()}'s diagnostics on this Mac. Nothing is uploaded. No chats, prompts, answers, file contents or keys are included.`}
      initialFocusRef={noteRef}>
      <div className="flex flex-col gap-3 p-4">
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">
          What happened? (optional)
          <textarea ref={noteRef} value={note} maxLength={OBSERVABILITY.bundle.noteMaxChars} rows={4} aria-label="What happened"
            onChange={(e) => { setNote(e.target.value); setPreview(null); }}
            className="w-full resize-y rounded-lg border border-field-border bg-background px-2.5 py-2 text-sm text-foreground shadow-none placeholder:text-subtle-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            placeholder="What you were doing, what you expected, what you saw." />
        </label>
        {preview ? (
          <div className="flex flex-col gap-2">
            <p className="text-xs text-muted-foreground">{preview.fileName} · {preview.files.length} files · {formatBytes(preview.totalBytes)} before compression</p>
            <ul aria-label="Files in the report" className="flex flex-wrap gap-1">
              {preview.files.map((f) => (
                <li key={f.name}>
                  <Button size="xs" variant={f.name === shown ? 'secondary' : 'ghost'} aria-pressed={f.name === shown} onClick={() => setShown(f.name)}>
                    {f.name} <span className="text-subtle-foreground">{formatBytes(f.bytes)}</span>
                  </Button>
                </li>
              ))}
            </ul>
            <pre aria-label={`Contents of ${shown ?? ''}`} className="max-h-licence-text-max overflow-auto whitespace-pre-wrap rounded-lg border border-border bg-well p-3 font-mono text-2xs text-well-foreground">
              {file?.preview || '(empty)'}
            </pre>
          </div>
        ) : null}
        <div className="flex justify-end gap-2">
          <Button variant="outline" onClick={() => close(false)}>Cancel</Button>
          {preview
            ? <Button disabled={busy} onClick={() => void save()}><FileArchive aria-hidden />Save to Downloads</Button>
            : <Button disabled={busy} onClick={() => void buildPreview()}>Preview contents</Button>}
        </div>
      </div>
    </Dialog>
  );
}
