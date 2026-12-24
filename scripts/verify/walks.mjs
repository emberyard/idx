// The named walks. Each drives the scratch app the way a person does and throws at the first thing that is not so.
// They can run alone or in this order; `restart` is last because it quits the app.
import { APPROVALS, BOX, FINISHED, QUESTIONS, QUIET, sleep, until } from './app.mjs';

const ARMED_MS = 900; // a request card ignores presses for a moment after it appears

const card = (chat, rest) => `[data-permission-card="${chat.id}"] ${rest}`;
const answered = (app, chat) => until(`${chat.title} to finish`, () => app.state(`['done', 'idle'].includes(s.sessions[${JSON.stringify(chat.id)}]?.status)`), 10000, 100);
const inBox = (text) => `document.querySelector(${JSON.stringify(BOX)})?.value === ${JSON.stringify(text)}`;

export const WALKS = {
  async send(app) {
    await app.open(QUIET[0]);
    await app.type('please check the loader');
    await app.key('enter');
    await app.inChat('fake reply to: please check the loader');
    await app.expect('an empty box', inBox(''));
  },

  async approve(app) {
    const chat = APPROVALS[0];
    await app.open(chat);
    await app.see('the approval card', card(chat, '[data-testid=approval-allow]'));
    await sleep(ARMED_MS);
    await app.click(card(chat, '[data-testid=approval-allow]'));
    await app.inChat('asked: allow');
    await answered(app, chat);
  },

  async question(app) {
    await app.open(QUESTIONS[0]);
    await app.see('the question', '[data-docked-question] [data-option]');
    await sleep(ARMED_MS);
    await app.click('[data-docked-question] [data-option]', 'unit PDFs');
    await app.click('[data-testid=question-submit]');
    await app.inChat('question: allow');
    await answered(app, QUESTIONS[0]);
  },

  async inbox(app) {
    const chat = APPROVALS[1];
    await app.key('mod+shift+i');
    const rowOf = (id) => `[data-testid=home-needs-row][data-session="${id}"]`;
    const row = rowOf(chat.id);
    await app.see('the waiting row in the Inbox', row);
    const waiting = await app.state(`${JSON.stringify([...APPROVALS, ...QUESTIONS].map((c) => c.id))}.filter((id) => s.sessions[id]?.status === 'needs_you')`);
    for (const id of waiting) await app.see(`the Inbox row of chat ${id}`, rowOf(id));
    if (!(await app.eval(`!!document.querySelector(${JSON.stringify(`${row}[data-open]`)})`))) await app.click(`${row} [data-testid=home-answer]`);
    await app.see('the answer card', '[data-testid=home-answer-card] [data-testid=approval-allow]');
    await sleep(ARMED_MS);
    await app.click('[data-testid=home-answer-card] [data-testid=approval-allow]');
    await answered(app, chat);
    await app.expect('the row to leave', `!document.querySelector(${JSON.stringify(row)})`, 15000);
  },

  async search(app) {
    const chat = FINISHED[0];
    await app.key('mod+k');
    await app.see('the search box', '[role=dialog] [role=option]');
    await app.page.send('Input.insertText', { text: chat.title });
    await app.expect('the chat in the results', `[...document.querySelectorAll('[role=dialog] [role=option]')][0]?.innerText.includes(${JSON.stringify(chat.title)})`);
    await app.key('enter');
    await until(`${chat.title} in front`, async () => (await app.front()) === chat.id, 8000, 50);
  },

  async 'new-chat'(app) {
    await app.open(QUIET[1]);
    const count = () => app.state('Object.keys(s.sessions).length');
    const before = await count();
    await app.key('mod+n');
    await app.see('the New chat page', '[data-new-chat-page]');
    await app.expect('the box has the focus', `document.activeElement?.matches(${JSON.stringify(BOX)})`);
    if ((await count()) !== before) throw new Error('a chat was made before anything was sent');
    await app.type('hello from a new chat');
    await app.key('enter');
    await app.inChat('fake reply to: hello from a new chat');
    if ((await count()) !== before + 1) throw new Error('the first send did not make exactly one chat');
  },

  // ticket 1969: words and pictures stay in their own chat and are never lost.
  async drafts(app) {
    const [a, b, c, d] = QUIET.slice(3, 7);
    const holds = (what, text) => app.expect(`${what}: the box holds "${text}"`, inBox(text), 5000);
    const chips = (what, n) => app.expect(`${what}: ${n} attached`, `document.querySelectorAll('form[aria-label=Composer] li[data-kind]').length === ${n}`, 8000);
    const clear = async () => { await app.click(BOX); await app.key('mod+a'); await app.eval(`document.querySelector(${JSON.stringify(BOX)}).select()`); await app.key('backspace'); await holds('cleared', ''); };
    const newChat = async () => { await app.key('mod+n'); await app.see('the New chat page', '[data-new-chat-page]'); };
    const place = async (name) => {
      await app.click('[data-strip=project]');
      await app.click('[role^=menuitem]', name);
      await app.expect(`the new chat in ${name}`, `document.querySelector('[data-strip=project]')?.innerText.includes(${JSON.stringify(name)})`);
    };
    const step = async (name, fn) => { try { await fn(); console.log(`  ok   ${name}`); } catch (e) { throw new Error(`${name}: ${e.message}`); } };

    await step('type in A, switch to B and back', async () => {
      await app.open(a); await app.type('words for a');
      await app.open(b); await holds('B', '');
      await app.open(a); await holds('A again', 'words for a');
    });
    await step('history search open, switch, Esc and Enter in B', async () => {
      await app.click(BOX); await app.key('ctrl+r');
      await holds('search query', '');
      await app.open(b); await app.click(BOX); await app.key('escape'); await holds('B after Esc', '');
      await app.key('enter'); await sleep(500); await holds('B after Enter', '');
      await app.open(a); await holds('A keeps its draft', 'words for a');
    });
    await step('a quote arrives while history search is open', async () => {
      await app.click(BOX); await app.key('ctrl+r');
      await app.eval(`window.__idxTest.actions.quoteInComposer(${JSON.stringify(a.id)}, 'a quoted line')`);
      await app.expect('the draft and the quote', `(() => { const v = document.querySelector(${JSON.stringify(BOX)}).value; return v.includes('words for a') && v.includes('a quoted line'); })()`, 5000);
      await clear();
    });
    await step('type while a reply streams', async () => {
      await app.host.call('session.send', { id: a.id, input: { text: '!stream' } }); // typed in the box, a first "!" is shell mode
      await until('the reply to start', () => app.state(`s.sessions[${JSON.stringify(a.id)}]?.status === 'working'`), 10000, 100);
      await app.type('typed during the reply');
      await app.open(b); await app.open(a); await holds('A', 'typed during the reply');
      await until('the reply to end', () => app.state(`s.sessions[${JSON.stringify(a.id)}]?.status !== 'working'`), 30000, 200);
      await holds('after the reply', 'typed during the reply');
      await clear();
    });
    await step('a picture stays with its chat', async () => {
      await app.attach([app.png('one.png')]); await chips('A', 1);
      await app.open(b); await chips('B', 0);
      await app.open(a); await chips('A again', 1);
    });
    await step('send, switch, the box stays empty', async () => {
      await app.type('send this one'); await app.key('enter');
      await app.inChat('fake reply to: send this one');
      await holds('after send', ''); await chips('after send', 0);
      await app.open(b); await app.open(a); await holds('after switching', ''); await chips('after switching', 0);
    });
    await step('New chat: change project, leave and return', async () => {
      await newChat(); await app.type('an idea for later');
      await place('ledger'); await holds('after the change', 'an idea for later');
      await app.open(b); await newChat(); await holds('No project has none of them', '');
      await place('ledger'); await holds('ledger still has them', 'an idea for later');
      await clear();
    });
    await step('two windows on New chat', async () => {
      await place('No project'); await app.type('shared words');
      await sleep(800);
      const two = await app.newWindow();
      await two.use(async () => { await newChat(); await holds('second window shows them', 'shared words'); await clear(); await sleep(800); });
      await holds('first window still shows them', 'shared words');
      await app.open(b); await newChat(); await holds('first window after leaving', 'shared words');
      await two.close();
      await clear();
    });
    await step('a failed send, then Edit', async () => {
      await app.open(c);
      app.breakAgent(true);
      try {
        await app.attach([app.png('two.png')]); await chips('before send', 1);
        await app.type('this cannot go yet'); await app.key('enter');
        await app.see('the Not sent bubble', '[data-outgoing=failed]', 15000);
        await holds('box after a failed send', '');
        await app.click('[data-outgoing-edit]');
        await holds('after Edit', 'this cannot go yet'); await chips('after Edit', 1);
        await app.open(d); await app.open(c); await holds('after switching', 'this cannot go yet'); await chips('after switching', 1);
      } finally { app.breakAgent(false); }
      await clear();
    });
    await step('a full box keeps the failed message', async () => {
      await app.open(d);
      app.breakAgent(true);
      try {
        await app.attach([app.png('three.png')]); await chips('before send', 1);
        await app.type('one picture'); await app.key('enter');
        await app.see('the Not sent bubble', '[data-outgoing=failed]', 15000);
        await app.attach(Array.from({ length: 20 }, (_, i) => app.png(`full-${i}.png`))); await chips('a full box', 20);
        await app.click('[data-outgoing-edit]');
        await sleep(500);
        await app.see('the bubble is still there', '[data-outgoing=failed]');
        await holds('nothing was moved', ''); await chips('still', 20);
        await app.click('[data-outgoing-discard]');
      } finally { app.breakAgent(false); }
    });
    await step('quit and reopen', async () => {
      await app.open(b); await app.type('kept over a restart'); await app.attach([app.png('four.png')]); await chips('B', 1);
      await sleep(1000);
      await app.quit(); await app.boot(); await app.openProjects();
      await app.open(b); await holds('after reopening', 'kept over a restart'); await chips('after reopening', 1);
      await app.open(a); await holds('a sent message does not return', ''); await chips('nor its picture', 0);
    });
  },

  async restart(app) {
    const chat = QUIET[2];
    await app.open(chat);
    await app.type('half written, not sent');
    await sleep(1000);
    const before = await app.state('Object.keys(s.sessions).length');
    await app.quit();
    await app.boot();
    await app.openProjects();
    await until('the same chats', async () => (await app.state('Object.keys(s.sessions).length')) === before, 15000, 100);
    await app.open(chat);
    await app.inChat(`${chat.title}: it reads the file once and keeps it.`);
    await app.expect('the half written message still in the box', inBox('half written, not sent'));
  },
};
