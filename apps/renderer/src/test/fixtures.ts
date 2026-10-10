import type { Attention, Message, Part, Permission, Profile, Project, Session } from '../host/rpc';

let n = 0;
const nextId = (p: string) => `${p}${++n}`;
export const T0 = 1_760_000_000_000;

export const makeProject = (o: Partial<Project> = {}): Project => ({
  id: nextId('p'), name: 'scratch', path: '/tmp/scratch', kind: 'sandbox',
  createdAt: T0, lastOpenedAt: T0, pinned: false, archived: false, ...o,
});
export const makeSession = (o: Partial<Session> = {}): Session => ({
  id: nextId('s'), projectId: 'p1', profileId: 'personal', kind: 'claude', title: 'Add farewell()',
  status: 'idle', createdAt: T0, updatedAt: T0, lastEventAt: T0, pinned: false, archived: false, ...o,
});
export const makeMessage = (o: Partial<Message> & Pick<Message, 'role' | 'parts'>): Message => ({
  id: nextId('m'), sessionId: 's1', ts: T0, ...o,
});
export const makeAttention = (o: Partial<Attention> = {}): Attention => ({
  sessionId: 's1', projectId: 'p1', kind: 'permission', since: T0, ...o,
});
export const makePermission = (o: Partial<Permission> = {}): Permission => ({
  id: nextId('perm'), sessionId: 's1', tool: 'Bash', input: { command: 'pnpm test' }, ts: T0, ...o,
});
export const makeProfile = (o: Partial<Profile> = {}): Profile => ({
  id: 'personal', label: 'Personal', provider: 'claude', env: {}, ...o,
});
export const textPart = (text: string): Part => ({ type: 'text', text });
