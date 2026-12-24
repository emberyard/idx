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
