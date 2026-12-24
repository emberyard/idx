// The named walks. Each drives the scratch app the way a person does and throws at the first thing that is not so.
// They can run alone or in this order; `restart` is last because it quits the app.
import { rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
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

  // ticket 1977: what was said in a chat's terminal is in the chat view afterwards, and the next message continues it.
  async terminal(app) {
    const account = await app.host.call('account.create', { kind: 'claude-subscription', label: 'Second', config: {} });
    await app.eval('window.__idxTest.actions.refreshProfiles().then(() => true)');
    await app.expect('the second account', `!!window.__idxTest.getState().profiles.find((p) => p.id === ${JSON.stringify(account.id)})`);
    const step = async (name, fn) => { try { await fn(); console.log(`  ok   ${name}`); } catch (e) { console.log(`  FAIL ${name}`); throw new Error(`${name}: ${e.message}`); } };
    const actions = (body) => app.eval(`(async () => { const a = window.__idxTest.actions; ${body}; return true; })()`);
    let id;
    const session = () => app.state(`s.sessions[${JSON.stringify(id)}]`);
    const starts = () => app.fakeLog().filter((e) => e.event === 'start' && e.terminalId);
    /** Opens (or returns to) the chat's terminal and waits for its CLI. `fresh` = the tab is new, so a CLI starts. */
    const toTerminal = async () => {
      const before = app.fakeLog().filter((e) => e.event === 'ready').length;
      await actions(`await a.openChatTerminal(${JSON.stringify(id)})`);
      await until('the CLI in the tab', () => app.fakeLog().filter((e) => e.event === 'ready').length > before, 20000, 100);
      return (await until('the handoff', async () => (await session())?.handoff?.terminalId, 8000, 100));
    };
    const key = async (data) => app.host.call('terminal.write', { terminalId: (await session()).handoff.terminalId, data });
    const turn = async (text) => {
      await key(`${text}\r`);
      await until(`the terminal to answer ${text}`, () => app.fakeLog().some((e) => e.event === 'turn' && e.prompt === text), 15000, 100);
    };
    const back = () => actions(`await a.returnToChat(${JSON.stringify(id)})`);
    const goOn = async (text) => {
      const want = (await session()).providerSessionId;
      await app.type(text); await app.key('enter');
      await app.inChat(`fake reply to: ${text}`);
      // The process that was handed this message (a model probe also starts the fake).
      const log = app.fakeLog();
      const read = log.findLast((e) => e.event === 'replay' && e.text === text);
      const sdk = log.findLast((e) => e.event === 'start' && e.pid === read?.pid);
      if (!sdk) throw new Error('no agent read the message');
      if (sdk.sessionId !== want || !sdk.args.some((a) => a === '--resume' || a.startsWith('--resume='))) throw new Error(`the message did not continue the conversation (wanted ${want}, got ${sdk.sessionId}, args ${JSON.stringify(sdk.args.filter((a) => /resume|session/.test(a)))})`);
      if (!String(sdk.configDir).includes(account.id)) throw new Error('the chat ran on another account');
      if ((await session()).profileId !== account.id) throw new Error('the account of the chat changed');
    };

    const newTerminalChat = async () => {
      await app.open(QUIET[0]);
      const before = await app.state('Object.keys(s.sessions)');
      const ready = app.fakeLog().filter((e) => e.event === 'ready').length;
      await actions('await a.newSession()');
      await actions(`a.setDraftProfile(${JSON.stringify(account.id)}); await a.startClaudeTerminal()`);
      id = await until('the new chat', async () => (await app.state('Object.keys(s.sessions)')).find((x) => !before.includes(x)), 10000, 100);
      await until('the CLI in the tab', () => app.fakeLog().filter((e) => e.event === 'ready').length > ready, 20000, 100);
    };

    await step('new terminal chat on the second account, three turns, back, continue', async () => {
      await newTerminalChat();
      if (!starts().at(-1).configDir.includes(account.id)) throw new Error('the terminal ran on another account');
      for (const t of ['alpha one', 'alpha two', 'alpha three']) await turn(t);
      await back();
      for (const t of ['alpha one', 'alpha two', 'alpha three']) await app.inChat(`reply to: ${t}`);
      await goOn('and now in the chat');
    });
    await step('/clear in the terminal is followed', async () => {
      await toTerminal();
      await key('/clear\r');
      await until('the clear', () => app.fakeLog().some((e) => e.event === 'clear'), 8000, 100);
      await turn('beta after clear');
      await back(); await app.inChat('reply to: beta after clear'); await goOn('continue beta');
    });
    await step('/resume of an earlier conversation is followed', async () => {
      const first = starts()[0].sessionId;
      await toTerminal(); await key(`/resume ${first}\r`);
      await until('the chat to follow', async () => (await session()).providerSessionId === first, 8000, 100);
      await turn('gamma after resume');
      await back(); await app.inChat('reply to: gamma after resume'); await goOn('continue gamma');
    });
    await step('the CLI quit and started by hand in the tab', async () => {
      await toTerminal();
      const exits = app.fakeLog().filter((e) => e.event === 'exit').length;
      await key('exit\r');
      await until('the CLI to quit', () => app.fakeLog().filter((e) => e.event === 'exit').length > exits, 8000, 100);
      const ready = app.fakeLog().filter((e) => e.event === 'ready').length;
      await sleep(500); await key('claude\r');
      await until('the hand-started CLI', () => app.fakeLog().filter((e) => e.event === 'ready').length > ready, 15000, 100);
      await turn('delta by hand');
      await back(); await app.inChat('reply to: delta by hand'); await goOn('continue delta');
    });
    await step('an app restart while the chat is in its terminal', async () => {
      await toTerminal(); await turn('epsilon before restart');
      await app.quit(); await app.stopHost(); await app.boot(); await app.openProjects();
      await app.open({ id, title: 'the terminal chat' });
      await back(); await app.inChat('reply to: epsilon before restart'); await goOn('continue epsilon');
    });
    await step('a hook that never arrives', async () => {
      writeFileSync(join(app.home, 'no-claude-hooks'), '');
      try {
        await toTerminal(); await key('/clear\r');
        await until('the clear', () => app.fakeLog().filter((e) => e.event === 'clear').length > 1, 8000, 100);
        await turn('zeta without hooks');
        await back(); await app.inChat('reply to: zeta without hooks'); await goOn('continue zeta');
      } finally { rmSync(join(app.home, 'no-claude-hooks'), { force: true }); }
    });
    await step('a chat already hit: nothing starts silently, and the menu finds its conversation', async () => {
      const empty = '11111111-1111-4111-8111-111111111111';
      await newTerminalChat();
      writeFileSync(join(app.home, 'no-claude-hooks'), '');
      try {
        await turn('eta the lost work');
        // What the old app left behind: the chat points at a conversation that was never written.
        await app.quit(); await app.stopHost();
        app.db((db) => db.prepare('UPDATE sessions SET provider_session_id = ? WHERE id = ?').run(empty, id));
        await app.boot(); await app.openProjects();
      } finally { rmSync(join(app.home, 'no-claude-hooks'), { force: true }); }
      await app.open({ id, title: 'the hit chat' });
      await back();
      const found = await app.host.call('session.terminalConversations', { id });
      if (!found.offer || found.items.length !== 1) throw new Error(`offer ${found.offer}, ${found.items.length} found`);
      const spoke = await app.host.call('session.send', { id, input: { text: 'are you there' } }).then(() => true, () => false);
      if (spoke && app.fakeLog().some((e) => e.event === 'start' && e.sessionId === empty)) throw new Error('an empty conversation was started');
      await app.click('[aria-label="More chat actions"]');
      await app.click('[role^=menuitem]', 'Find the terminal conversation');
      await app.click('[data-testid=terminal-conversations] button', 'Use this one');
      await app.inChat('reply to: eta the lost work');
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
