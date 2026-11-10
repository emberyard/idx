import { CLI_MARK } from '#config';
import type { Project, Session } from '../host/rpc';
import { sessionLabel } from '../store/selectors';

/** The CLI's display name. */
const cliName = (raw: string): string => (CLI_MARK.names as Record<string, string>)[raw] ?? raw;

/**
 * One paragraph another CLI can read to pick the chat up. No paths from the machine, no secrets, no field labels. Moved from the Board
 * (`cockpit/model.ts`); the Inbox row menu and key H copy it.
 */
export function handoffText(x: Session, project: Pick<Project, 'name'> | undefined): string {
  const title = sessionLabel(x);
  const who = [cliName(x.labels?.cli ?? x.kind), x.labels?.model ?? x.model ?? ''].filter(Boolean).join(' ');
  const name = project?.name ?? '';
  const where = x.labels?.branch ? `${name} on ${x.labels.branch}` : name;
  const did = x.labels?.did;
  const files = did?.files ? ` It touched ${did.files} ${did.files === 1 ? 'file' : 'files'} (+${did.add ?? 0} −${did.del ?? 0}).` : '';
  const preview = (x.preview ?? x.titleFull ?? '').trim().replace(/[.]+$/, '');
  const note = preview && preview !== title ? ` ${preview}.` : '';
  return `Continue "${title}"${where ? ` in ${where}` : ''}${who ? ` with ${who}` : ''}.${files}${note}`;
}
