import { useIdx } from '../../store/context';
import { About as AboutBody, Notices } from '../About';

/** About (ticket 1165, L0): today's page; `notices` (the old id) shows Third-party notices, its sub-view, with its own way back to About. */
export function About() {
  const sub = useIdx((s) => s.settingsSub);
  return sub === 'notices' ? <Notices /> : <AboutBody />;
}
