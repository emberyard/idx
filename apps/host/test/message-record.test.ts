import { describe, expect, it } from 'vitest';
import { openDatabase } from '../src/db/database.js';
import { MessageRecords } from '../src/sessions/message-record.js';

const setup = () => {
  const db = openDatabase(':memory:');
  db.pragma('foreign_keys = OFF');
  let at = 1000;
  const records = new MessageRecords({ db, now: () => ++at, log: () => undefined, giveBack: () => undefined });
  let made = 0;
  const returned = (id: string, clientId: string) => db.prepare("INSERT INTO outbox (id, session_id, text, images, delivery, held_by, state, reason, created_at, client_id) VALUES (?, 's1', ?, '[\"/tmp/a.png\"]', 'queue', 'host', 'returned', 'gone', ?, ?)").run(id, id, ++made * 5, clientId);
  const rows = () => db.prepare('SELECT text, images, state, reason, created_at AS at, client_id AS c FROM outbox ORDER BY created_at, rowid').all();
  return { db, records, returned, rows };
};
const CID = '00000000-0000-4000-8000-000000000001';

describe('ticket 1874: a returned message stays until it is confirmed, sent again, or withdrawn', () => {
  it('two windows never both take it; a closed window lets go; only the holder confirms', () => {
    const { records, returned, rows } = setup();
    returned('m1', CID);
    expect(records.take('s1', { keep: true, from: 1 })).toHaveLength(1);
    expect(records.take('s1', { keep: true, from: 2 })).toHaveLength(0);
    records.confirm(['m1'], 2);
    expect(rows()).toHaveLength(1);
    records.clientClosed(1);
    expect(records.take('s1', { keep: true, from: 2 })[0]!.message).toMatchObject({ id: 'm1', text: 'm1', images: ['/tmp/a.png'], reason: 'gone', clientId: CID });
    records.confirm(['m1'], 2);
    expect(rows()).toHaveLength(0);
  });

  it('sent again under the same id it runs once, and keeps its place if it fails again', async () => {
    const { records, returned, rows } = setup();
    returned('m1', CID);
    returned('m2', '00000000-0000-4000-8000-000000000002');
    let ran = 0;
    await expect(records.accept('s1', { text: 'm1', clientId: CID }, { record: true }, async () => { ran += 1; throw new Error('refused'); })).rejects.toThrow('refused');
    expect(ran).toBe(1);
    expect(rows()).toMatchObject([{ text: 'm1', state: 'returned', at: 5, c: CID, reason: 'Send failed: refused' }, { text: 'm2', state: 'returned', at: 10 }]);
  });
});
