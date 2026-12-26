import { describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/database.js';
import { MessageRecords } from '../src/sessions/message-record.js';

const setup = () => {
  const db = openDatabase(':memory:');
  db.pragma('foreign_keys = OFF');
  let at = 1000;
  const records = new MessageRecords({ db, now: () => ++at, log: () => undefined, giveBack: () => undefined, resumed: () => undefined });
  let made = 0;
  const returned = (id: string, clientId: string) => db.prepare("INSERT INTO outbox (id, session_id, text, images, delivery, held_by, state, reason, created_at, client_id) VALUES (?, 's1', ?, '[\"/tmp/a.png\"]', 'queue', 'host', 'returned', 'gone', ?, ?)").run(id, id, ++made * 5, clientId);
  const rows = () => db.prepare('SELECT text, images, state, reason, created_at AS at, client_id AS c FROM outbox ORDER BY created_at, rowid').all();
  return { db, records, returned, rows };
};
const CID = '00000000-0000-4000-8000-000000000001';

describe('ticket 1878: a paused message is sent only when the person resumes it', () => {
  it('a repeat of its id is answered with the row and sends nothing', async () => {
    const { records, returned, rows } = setup();
    returned('m1', CID);
    let ran = 0;
    await expect(records.accept('s1', { text: 'm1', clientId: CID }, { record: true }, async () => { ran += 1; return { messageId: 'x' }; })).resolves.toEqual({ messageId: 'm1' });
    expect(ran).toBe(0);
    expect(rows()).toHaveLength(1);
  });

  it('resumed it runs once, and keeps its place if it fails again', async () => {
    const { records, returned, rows } = setup();
    returned('m1', CID);
    returned('m2', '00000000-0000-4000-8000-000000000002');
    let ran = 0;
    await expect(records.accept('s1', { text: 'm1', clientId: CID, resume: true }, { record: true }, async () => { ran += 1; throw new Error('refused'); })).rejects.toThrow('refused');
    expect(ran).toBe(1);
    expect(rows()).toMatchObject([{ text: 'm1', state: 'returned', at: 5, c: CID, reason: 'Send failed: refused' }, { text: 'm2', state: 'returned', at: 10 }]);
  });

  it('a Stop-and-send that fails keeps the words in the chat', async () => {
    const { records, rows } = setup();
    await expect(records.accept('s1', { text: 'instead', clientId: CID, delivery: 'redirect' }, { record: true }, async () => { throw new Error('the agent went away'); })).rejects.toThrow('went away');
    expect(rows()).toMatchObject([{ text: 'instead', state: 'returned', c: CID }]);
  });
});
