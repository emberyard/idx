// The named walks. Each drives the scratch app the way a person does and throws at the first thing that is not so.
// They can run alone or in this order; `restart` is last because it quits the app.
import { rmSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { APPROVALS, BOX, FINISHED, QUESTIONS, QUIET, LONG, CARRIED, sleep, until } from './app.mjs';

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
    await app.see('the question', '[data-question-card] [data-option]');
    await sleep(ARMED_MS);
    await app.click('[data-question-card] [data-option]', 'unit PDFs');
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
    await app.see('Allow on the row', `${row} [data-testid=approval-allow]`);
    await sleep(ARMED_MS);
    await app.click(`${row} [data-testid=approval-allow]`);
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
    await step('started by hand, then the tab is closed', async () => {
      await toTerminal();
      const exits = app.fakeLog().filter((e) => e.event === 'exit').length;
      await key('exit\r');
      await until('the CLI to quit', () => app.fakeLog().filter((e) => e.event === 'exit').length > exits, 8000, 100);
      const ready = app.fakeLog().filter((e) => e.event === 'ready').length;
      await sleep(500); await key('claude\r');
      await until('the hand-started CLI', () => app.fakeLog().filter((e) => e.event === 'ready').length > ready, 15000, 100);
      await turn('mu by hand'); await sleep(500);
      // As the tab's close button does it: the window drops the tab, the host ends its shell.
      const { projectId, handoff } = await session();
      await actions(`a.closeTerminal(${JSON.stringify(projectId)}, ${JSON.stringify(handoff.terminalId)})`);
      await app.host.call('terminal.close', { terminalId: handoff.terminalId });
      await until('the chat to be back', async () => !(await session()).handoff, 8000, 100);
      await app.inChat('reply to: mu by hand'); await goOn('continue mu');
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
    await step('a helper the CLI in the tab started is never taken for the chat', async () => {
      await newTerminalChat();
      await turn('theta mine');
      const mine = (await session()).providerSessionId;
      await key('helper\r');
      await until('the helper', () => app.fakeLog().some((e) => e.event === 'helper'), 8000, 100);
      await back();
      if ((await session()).providerSessionId !== mine) throw new Error('the chat took the helper’s conversation');
      await goOn('continue theta');
    });
    await step('what another chat had before its /clear is not offered', async () => {
      await newTerminalChat();
      await turn('iota of the first chat');
      const a = id;
      const old = (await session()).providerSessionId;
      await key('/clear\r');
      await until('the chat to follow', async () => (await session()).providerSessionId !== old, 8000, 100);
      await turn('iota after clear'); await back();
      await newTerminalChat(); await back();
      const found = await app.host.call('session.terminalConversations', { id });
      if (found.items.some((c) => c.id === old)) throw new Error('another chat’s conversation is offered');
      await app.host.call('session.useConversation', { id, providerSessionId: old }).then(() => { throw new Error('another chat’s conversation was taken'); }, () => undefined);
      if (a === id) throw new Error('no second chat');
    });
    await step('a chat from an older version: nothing starts silently, and the menu finds its conversation', async () => {
      await newTerminalChat();
      await turn('eta the lost work');
      // What an older version left behind: the chat points at a conversation never written, nothing read back, nothing recorded.
      const empty = '11111111-1111-4111-8111-111111111111';
      await back();
      await app.quit(); await app.stopHost();
      app.db((db) => {
        db.prepare('UPDATE sessions SET provider_session_id = ?, handoff = NULL, transcript_mark = NULL WHERE id = ?').run(empty, id);
        db.prepare('DELETE FROM messages WHERE session_id = ?').run(id);
        for (const key of ['terminalStay:', 'terminalSubmitted:', 'terminalAsk:', 'heldConversations:']) db.prepare('DELETE FROM settings WHERE key = ?').run(key + id);
      });
      await app.boot(); await app.openProjects();
      await app.open({ id, title: 'the hit chat' });
      // A message from the phone (and its repeat) waits, unsent, with words that make sense there.
      const phone = () => app.host.call('session.send', { id, input: { text: 'are you there', clientId: '55555555-5555-4555-8555-555555555555', via: 'phone' } });
      await phone(); await phone();
      await app.inChat('Open this chat on your Mac to choose its conversation.');
      const agentGot = () => app.fakeLog().filter((e) => e.event === 'replay' && e.text === 'are you there').length;
      if (agentGot() !== 0) throw new Error('the message went before the pick');
      const found = await app.host.call('session.terminalConversations', { id });
      if (!found.offer || !found.items.some((c) => c.words === 'eta the lost work')) throw new Error(`offer ${found.offer}, ${found.items.length} found, not this one`);
      await app.click('[aria-label="Chat menu"]');
      await app.click('[role^=menuitem]', 'Find the terminal conversation');
      await app.see('the list', '[data-testid=terminal-conversations]');
      await app.eval(`[...document.querySelectorAll('[data-testid=terminal-conversations] li')].find((li) => li.innerText.includes('eta the lost work')).querySelector('button').click()`);
      await app.inChat('reply to: eta the lost work');
      await app.inChat('fake reply to: are you there');
      if (agentGot() !== 1) throw new Error(`the waiting message was sent ${agentGot()} times`);
    });
    await step('a healthy chat is left alone; a prompt that went elsewhere gets one quiet note and Keep this one', async () => {
      await newTerminalChat();
      await turn('kappa mine');
      const { providerSessionId: mine } = await session();
      const cwd = starts().at(-1).cwd;
      const folder = join(app.home, '.claude', 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'));
      const elsewhere = (id_, words) => writeFileSync(join(folder, `${id_}.jsonl`), JSON.stringify({ type: 'user', sessionId: id_, cwd, entrypoint: 'cli', timestamp: new Date().toISOString(), uuid: id_, message: { role: 'user', content: words } }) + '\n');
      elsewhere('33333333-3333-4333-8333-333333333333', 'someone else again');
      await back();
      if ((await app.host.call('session.terminalConversations', { id })).offer) throw new Error('a healthy chat is nagged');
      await toTerminal(); await turn('kappa more');
      // As if that prompt had gone elsewhere: the chat's own was not written during this stay.
      utimesSync(join(folder, `${mine}.jsonl`), 1, 1);
      elsewhere('44444444-4444-4444-8444-444444444444', 'where it went');
      await back();
      await app.inChat('The terminal also used another conversation');
      await app.click('[aria-label="Chat menu"]');
      await app.click('[role^=menuitem]', 'Find the terminal conversation');
      await app.click('[data-testid=terminal-conversations-keep]');
      await app.expect('the list to close', `!document.querySelector('[data-testid=terminal-conversations]')`);
      const after = await app.host.call('session.terminalConversations', { id });
      if (after.offer || (await session()).providerSessionId !== mine) throw new Error('Keep this one did not keep it');
    });
    await step('nothing typed beside someone else’s terminal conversation: the chat stays usable, also after Start over', async () => {
      await newTerminalChat();
      const cwd = starts().at(-1).cwd;
      const other = '22222222-2222-4222-8222-222222222222';
      writeFileSync(join(app.home, '.claude', 'projects', cwd.replace(/[^A-Za-z0-9]/g, '-'), `${other}.jsonl`), JSON.stringify({ type: 'user', sessionId: other, cwd, entrypoint: 'cli', timestamp: new Date().toISOString(), uuid: other, message: { role: 'user', content: 'someone else' } }) + '\n');
      await back();
      await app.host.call('session.send', { id, input: { text: 'first words' } });
      await app.inChat('fake reply to: first words');
      await newTerminalChat(); await back();
      await app.host.call('session.startOver', { id });
      await app.host.call('session.send', { id, input: { text: 'after start over' } });
      await app.inChat('fake reply to: after start over');
    });
    await step('with another chat in front: state, new reply, last line, name, search and usage', async () => {
      await newTerminalChat();
      await app.open(QUIET[1]);
      await turn('omicron question');
      await until('done, named by its first line, unread', async () => (await app.state(`(() => { const x = s.sessions[${JSON.stringify(id)}]; return x.status === 'done' && x.title === 'Omicron question' && x.preview === 'omicron question' && s.attention.some((a) => a.sessionId === x.id && a.kind === 'done' && !a.seen); })()`)) || undefined, 2000, 100);
      await app.key('mod+shift+i');
      // ticket 2035: a finished result is one line; its last reply is said on hover.
      const row = `document.querySelector('[data-testid="inbox-review-row"][data-session=${JSON.stringify(id)}]')`;
      await app.expect('its row under To review', `${row}?.innerText.includes('Omicron question')`);
      const at = await app.eval(`(() => { const r = [...${row}.querySelectorAll('*')].find((e) => e.children.length === 0 && e.textContent === 'Omicron question').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
      await app.page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x - 1, y: at.y });
      await app.page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: at.x, y: at.y });
      await app.expect('its last reply on hover', `document.body.innerText.includes('reply to: omicron question')`);
      const hits = await app.host.call('session.search', { query: 'omicron', limit: 10 });
      if (!hits.some((h) => h.sessionId === id)) throw new Error('search does not find what was said');
      await key('agents\r');
      const used = () => app.db((db) => db.prepare('SELECT DISTINCT role FROM usage_messages WHERE chat_id = ?').all(id).map((r) => r.role));
      await until('usage of the chat and its agents', () => used().includes('main') && used().includes('helper'), 30000, 500);
    });
  },

  // ticket 1975: a 3,000 message chat keeps the reader's place and lands where it is asked to. Real wheel, keys and clicks.
  async 'long-chat'(app) {
    const rows = await app.addLong();
    if (rows !== 3000) throw new Error(`seeded ${rows} messages, not 3,000`);
    await app.page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
    // Never the person's clipboard: a copy lands in the page.
    await app.eval(`navigator.clipboard.writeText = async (t) => { window.__copied = t; }; true`);
    const bad = [];
    const check = (ok, what) => { if (!ok) bad.push(what); return ok; };
    const dpr = await app.eval('devicePixelRatio');
    /** At the bottom of a chat opened afresh: only the newest rows are mounted again. */
    const fresh = async () => { await app.open(LONG); await app.key('mod+shift+l'); await sleep(400); await app.open(QUIET[0]); await app.open(LONG); await sleep(500); };
    const step = async (name, fn) => { const n = bad.length; const t = Date.now(); try { await fn(); } catch (e) { bad.push(`${name}: ${e.message}`); } console.log(`  ${bad.length === n ? 'ok  ' : 'FAIL'} ${name} (${((Date.now() - t) / 1000).toFixed(1)} s)${bad.slice(n).map((b) => `\n       ${b}`).join('')}`); };
    const P = `const log = document.querySelector('[data-transcript-log]'); let sc = log?.parentElement; while (sc && !/auto|scroll/.test(getComputedStyle(sc).overflowY)) sc = sc.parentElement;`;
    const page = (body) => app.eval(`(() => { ${P} ${body} })()`);
    const gap = () => page('return Math.max(0, Math.round(sc.scrollHeight - sc.scrollTop - sc.clientHeight));');
    const atEnd = async (what) => {
      await app.expect(`${what}: at the newest row`, `(() => { ${P} return !!log && sc.dataset.moreBelow !== '1' && sc.scrollHeight - sc.scrollTop - sc.clientHeight <= 4 && log.innerText.includes('Answer 40 ends here'); })()`, 6000)
        .catch(async () => { bad.push(`${what}: not at the newest row (gap ${await gap()}, ${await page(`return sc.dataset.moreBelow === '1' ? 'old part on screen' : 'tail on screen'`)})`); });
    };
    /** The piece of text being read: the first one starting below the upper third of the thread. */
    const mark = () => page(`const box = sc.getBoundingClientRect(); const el = [...log.querySelectorAll('p, li, pre, tr, [data-user-row]')].find((e) => { const r = e.getBoundingClientRect(); return r.height > 0 && r.top >= box.top + 60 && r.top < box.bottom; }); window.__read = el ?? null; return el ? { top: el.getBoundingClientRect().top - box.top, text: el.textContent.slice(0, 120) } : null;`);
    const where = (text) => page(`const box = sc.getBoundingClientRect(); let el = window.__read; if (!el?.isConnected) el = [...log.querySelectorAll('p, li, pre, tr, [data-user-row]')].find((e) => e.textContent.slice(0, 120) === ${JSON.stringify(text)}); return el ? el.getBoundingClientRect().top - box.top : null;`);
    const wheel = async (dy) => {
      const at = await page('const r = sc.getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) };');
      await app.page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: at.x, y: at.y, deltaX: 0, deltaY: dy });
    };
    const still = async () => { let was = NaN; for (let i = 0; i < 40; i++) { const now = await page('return sc.scrollTop + sc.scrollHeight;'); if (now === was) return; was = now; await sleep(120); } };
    const onScreen = (text) => page(`const box = sc.getBoundingClientRect(); return [...log.querySelectorAll('p, li, [data-user-row]')].some((e) => { const r = e.getBoundingClientRect(); return e.textContent.includes(${JSON.stringify(text)}) && r.bottom > box.top && r.top < box.bottom; });`);
    const topPrompt = () => page(`const box = sc.getBoundingClientRect(); const row = [...log.querySelectorAll('[data-user-row]')].map((e) => ({ t: e.textContent, d: e.getBoundingClientRect().top - box.top })).filter((e) => e.d > -10).sort((a, b) => a.d - b.d)[0]; return row ? { n: Number(row.t.match(/Prompt (\\d+)/)?.[1]), d: Math.round(row.d) } : null;`);
    const other = QUIET[0];
    const long = () => app.open(LONG);

    await step('opens at the end', async () => { await long(); await app.expect('the long chat', `document.querySelector('[data-transcript-log]')?.innerText.includes('Answer 40 ends here')`); await still(); await atEnd('first open'); });

    await step('scroll up through many pages: the row being read never jumps', async () => {
      let jumps = 0; let worst = 0; let n = 0; let late = 0;
      for (; n < 260; n++) {
        const a = await mark();
        const before = await page('return sc.scrollTop;');
        await wheel(-500); await sleep(60); await still();
        const top = await page('return sc.scrollTop;');
        if (a) {
          const now = await where(a.text);
          const moved = now === null ? null : now - a.top;
          // The wheel moves the page 500 px down, less only where it hit the top.
          if (moved === null || (Math.abs(moved - 500) > 3 && !(before < 500 && moved >= -3 && moved < 503))) { jumps++; worst = Math.max(worst, moved === null ? 9999 : Math.abs(moved - 500)); }
          if (n % 8 === 0) { const h = await mark(); await sleep(500); const d = h ? await where(h.text) : null; if (h && (d === null || Math.abs(d - h.top) > 2)) late++; }
        }
        const done = await page(`return sc.scrollTop < 1 && !log.hasAttribute('data-earlier') && !log.getAttribute('data-find-from');`);
        if (done) break;
      }
      check(n < 260, 'never reached the first message');
      check(jumps === 0, `${jumps} of ${n} wheel steps moved the read row by the wrong amount (worst ${Math.round(worst)} px)`);
      check(late === 0, `${late} times the read row moved while nothing was scrolled`);
      check(await onScreen('Prompt 1:'), 'prompt 1 is not on screen at the top');
    });

    await step('switching to another chat and back keeps the place', async () => {
      for (let i = 0; i < 12; i++) await wheel(400);
      await sleep(200); await still();
      const a = await mark();
      await app.open(other); await app.inChat(`${other.title}: it reads the file`); await long(); await sleep(300); await still();
      const d = await where(a.text);
      check(d !== null && Math.abs(d - a.top) <= 8, `the read row ${d === null ? 'is gone' : `moved ${Math.round(d - a.top)} px`}`);
    });

    await step('a reply streaming while scrolled up does not move the page, and selection stays', async () => {
      const a = await mark();
      const sel = await page(`const r = window.__read.getBoundingClientRect(); return { x: r.left + 2, y: r.top + 9, w: Math.min(r.width - 4, 300) };`);
      await app.host.call('session.send', { id: LONG.id, input: { text: '!stream' } });
      await until('the reply to start', () => app.state(`s.sessions[${JSON.stringify(LONG.id)}]?.status === 'working'`), 10000, 100);
      const m = (type, x, extra = {}) => app.page.send('Input.dispatchMouseEvent', { type, x, y: sel.y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });
      await m('mousePressed', sel.x); await m('mouseMoved', sel.x + sel.w / 2); await m('mouseMoved', sel.x + sel.w); await m('mouseReleased', sel.x + sel.w);
      const picked = await app.eval('String(getSelection())');
      check(picked.length > 0, 'nothing could be selected');
      let moved = 0;
      while (await app.state(`s.sessions[${JSON.stringify(LONG.id)}]?.status === 'working'`)) { const d = await where(a.text); moved = Math.max(moved, d === null ? 9999 : Math.abs(d - a.top)); await sleep(100); }
      check(moved <= 2, `the page moved ${Math.round(moved)} px`);
      check((await app.eval('String(getSelection())')) === picked, 'the selection was lost');
    });

    await step('Latest lands at the newest row and stays there', async () => {
      await app.click('button[aria-label="Jump to latest"]'); await sleep(300); await still();
      await app.expect('at the end', `(() => { ${P} return sc.scrollHeight - sc.scrollTop - sc.clientHeight <= 4; })()`, 5000);
      await app.host.call('session.send', { id: LONG.id, input: { text: '!stream' } });
      await until('the reply to start', () => app.state(`s.sessions[${JSON.stringify(LONG.id)}]?.status === 'working'`), 10000, 100);
      let worst = 0;
      while (await app.state(`s.sessions[${JSON.stringify(LONG.id)}]?.status === 'working'`)) { await sleep(300); worst = Math.max(worst, await gap()); }
      await still();
      check(worst <= 60 && (await gap()) <= 4, `at the bottom it fell behind (${worst} px while streaming, ${await gap()} px after)`);
    });

    await step('after a long wait at the bottom the older rows are let go and the page stays', async () => {
      for (let i = 0; i < 30; i++) await wheel(-600);
      await sleep(400);
      await app.key('mod+shift+l'); await sleep(400); await still();
      const before = await page(`return log.querySelectorAll(':scope > [data-row-id]').length;`);
      const a = await mark();
      await sleep(21500); await still();
      const after = await page(`return log.querySelectorAll(':scope > [data-row-id]').length;`);
      const d = a ? await where(a.text) : null;
      check(after < before, `rows were not released (${before} then ${after})`);
      check((await gap()) <= 4 && d !== null && Math.abs(d - a.top) <= 2, `the page moved when rows were released (gap ${await gap()}, row ${d === null ? 'gone' : Math.round(d - a.top)})`);
    });

    const search = async () => {
      await app.open(other);
      await app.key('mod+k'); await app.see('the search box', '[role=dialog] [role=option]');
      await app.page.send('Input.insertText', { text: 'zebrafish marker' });
      await app.expect('the message hit', `[...document.querySelectorAll('[role=dialog] [role=option]')].some((o) => o.innerText.includes('zebrafish'))`, 15000);
      await app.click('[role=dialog] [role=option]', 'zebrafish');
      await until('the long chat in front', async () => (await app.front()) === LONG.id, 8000, 50);
    };
    /** A search hit in a chat that shows only its newest rows: an old part with "Show later" under it. */
    const oldPart = async () => { await fresh(); await search(); await app.expect('an old part', `document.querySelector('[data-show-later]') !== null`, 8000); await sleep(400); await still(); };
    // A fresh window, so the old hit is far above what is loaded.
    await step('a search hit lands on the right row', async () => {
      await search();
      await app.expect('the hit mounted', `document.querySelector('[data-transcript-log]')?.innerText.includes('zebrafish marker')`, 15000);
      await sleep(400); await still();
      check(await onScreen('zebrafish marker'), 'the hit is not on screen');
      check(!(await app.eval(`document.body.innerText.includes('too far back')`)), 'it said the message is too far back');
    });

    await step('an old hit, then Show later, then Latest', async () => {
      await oldPart();
      check(await onScreen('zebrafish marker'), 'the hit is not on screen');
      const a = await mark();
      // Pressed where it is: scrolling a mouse to it brings the next rows by itself (the next step).
      await app.eval(`document.querySelector('[data-show-later]').click()`); await sleep(300); await still();
      const d = await where(a.text);
      check(d !== null && Math.abs(d - a.top) <= 3, `Show later moved the read row (${d === null ? 'gone' : Math.round(d - a.top)})`);
      await app.key('mod+shift+l'); await sleep(400); await still();
      await atEnd('Latest from an old search hit after Show later');
    });

    await step('scrolling down and up through an old part never jumps', async () => {
      await oldPart();
      let jumps = 0; let worst = 0;
      for (const dy of [...Array(30).fill(500), ...Array(20).fill(-500)]) {
        const a = await mark(); const before = await page('return sc.scrollTop;'); await wheel(dy); await sleep(60); await still();
        const now = a ? await where(a.text) : null; const want = -dy;
        if (a && before >= 500 && (now === null || Math.abs(now - a.top - want) > 3) && (await gap()) > 4) { jumps++; worst = Math.max(worst, now === null ? 9999 : Math.abs(now - a.top - want)); }
      }
      check(jumps === 0, `${jumps} of 50 wheel steps jumped (worst ${Math.round(worst)} px)`);
    });

    await step('sending from an old part lands at the newest row', async () => {
      await oldPart();
      await app.type('one more look please'); await app.key('enter');
      await app.inChat('fake reply to: one more look please'); await sleep(500); await still();
      check((await gap()) <= 4 && (await onScreen('one more look please')), `not at the newest row (gap ${await gap()})`);
    });

    await step('switching away and back on an old part keeps the place', async () => {
      await oldPart();
      await wheel(-300); await sleep(300); await still();
      const a = await mark();
      await app.open(other); await long(); await sleep(400); await still();
      const d = await where(a.text);
      check(d !== null && Math.abs(d - a.top) <= 3, `the read row ${d === null ? 'is gone' : `moved ${Math.round(d - a.top)} px`}`);
      await app.key('mod+shift+l'); await sleep(400); await still(); await atEnd('the Latest key from an old part');
    });

    await step('⌘F finds what is off screen and lands on it', async () => {
      await fresh(); await app.key('mod+f');
      await app.see('the find box', '[aria-label="Find in transcript"] input');
      await app.page.send('Input.insertText', { text: 'zebrafish' });
      await sleep(1500); await still();
      check(await onScreen('zebrafish marker'), 'find did not land on the match');
      await app.key('escape'); await app.key('mod+shift+l'); await sleep(400); await still();
    });

    await step('previous and next prompt reach every prompt', async () => {
      await app.open(other); await long(); await app.key('mod+shift+l'); await sleep(300); await still();
      await app.eval('document.activeElement?.blur()');
      const seen = new Set();
      let presses = 0;
      for (; presses < 160 && !seen.has(1); presses++) { await app.key('mod+ctrl+up'); await sleep(120); await still(); const t = await topPrompt(); if (t && t.d <= 40) seen.add(t.n); }
      const missed = Array.from({ length: 40 }, (_, i) => i + 1).filter((n) => !seen.has(n));
      check(missed.length === 0, `previous prompt skipped ${missed.join(', ')} (${presses} presses)`);
      const down = new Set();
      for (let i = 0; i < 80 && !down.has(40); i++) { await app.key('mod+ctrl+down'); await sleep(120); await still(); const t = await topPrompt(); if (t) down.add(t.n); }
      const missedDown = Array.from({ length: 39 }, (_, i) => i + 2).filter((n) => !down.has(n));
      check(missedDown.length === 0, `next prompt skipped ${missedDown.join(', ')}`);
    });

    await step('the marks at the side lead to their prompts', async () => {
      await app.key('mod+shift+l'); await sleep(300); await still();
      const ticks = await app.eval(`[...document.querySelectorAll('[data-prompt-tick]')].map((b) => ({ i: Number(b.dataset.promptTick), label: b.getAttribute('aria-label') }))`);
      check(ticks.length > 1 && ticks.length <= 24, `${ticks.length} marks`);
      check(await app.eval(`(() => { const n = document.querySelector('[data-testid=prompt-rail]').getBoundingClientRect(); return [...document.querySelectorAll('[data-prompt-tick]')].every((b) => { const r = b.getBoundingClientRect(); return r.top >= n.top - 1 && r.bottom <= n.bottom + 1; }); })()`), 'the marks spill out of their strip');
      const wrong = [];
      for (const t of [ticks.at(-1), ticks[0], ticks[Math.floor(ticks.length / 2)], ticks[3]]) {
        const id = await page(`return log.getAttribute('data-prompts').split(' ')[${t.i}];`);
        await app.click(`[data-prompt-tick="${t.i}"]`); await sleep(600); await still();
        const d = await page(`const r = log.querySelector('[data-prompt-id="' + ${JSON.stringify(id)} + '"]'); return r ? Math.round(r.getBoundingClientRect().top - sc.getBoundingClientRect().top) : null;`);
        if (d === null || d < 0 || (d > 60 && (await gap()) > 4)) wrong.push(`${t.label}: its prompt is at ${d} px`);
      }
      check(wrong.length === 0, wrong.join('; '));
    });

    await step('a carried-on chat keeps a mark for the earlier prompt', async () => {
      await app.open(CARRIED); await app.inChat('And the second caller?'); await app.inChat(`${CARRIED.parent.title}: what does`); await still();
      await app.expect('its mark', `document.querySelector('[data-prompt-tick="0"]') !== null`, 5000);
      await app.click('[data-prompt-tick="0"]'); await sleep(300); await still();
      check(await onScreen(`${CARRIED.parent.title}: what does`), 'the first mark did not lead to the earlier prompt');
    });

    await step('copy whole chat holds everything', async () => {
      await app.open(other); await long(); await sleep(300);
      await app.key('mod+alt+o');
      await app.expect('the copy', `typeof window.__copied === 'string'`, 30000);
      const copied = await app.eval('window.__copied');
      const missing = Array.from({ length: 40 }, (_, i) => i + 1).filter((n) => !copied.includes(`Prompt ${n}:`) || !copied.includes(`Answer ${n} ends here`));
      check(missing.length === 0, `the copy misses turns ${missing.join(', ')}`);
    });

    for (const [w, h] of [[900, 700], [2560, 1300]]) {
      await step(`${w} wide: end, scroll up, place kept, Latest`, async () => {
        const id = (await app.run.main.eval('__idxWindows.list()'))[0].id;
        await app.run.main.eval(`__idxWindows.setBounds(${JSON.stringify(id)}, { x: 0, y: 0, width: ${w}, height: ${h} })`);
        await sleep(600);
        await app.open(other); await long(); await app.key('mod+shift+l'); await sleep(400); await still();
        check((await gap()) <= 4, `not at the end (gap ${await gap()})`);
        check(await app.eval(`(() => { const n = document.querySelector('[data-testid=prompt-rail]').getBoundingClientRect(); return [...document.querySelectorAll('[data-prompt-tick]')].every((b) => { const r = b.getBoundingClientRect(); return r.top >= n.top - 1 && r.bottom <= n.bottom + 1; }); })()`), 'the marks spill out of their strip');
        const step500 = 500 * dpr / (await app.eval('devicePixelRatio')); // the display size may zoom a wide window
        let jumps = 0; let worst = 0;
        for (let i = 0; i < 25; i++) {
          const a = await mark(); const before = await page('return sc.scrollTop;'); await wheel(-500); await sleep(60); await still(); const now = a ? await where(a.text) : null;
          if (!a) continue;
          // Less than a full step only where the wheel hit the top of what was mounted.
          const moved = now === null ? null : now - a.top;
          if (moved === null || (Math.abs(moved - step500) > 3 && !(before < step500 && moved >= before - 3 && moved < step500 + 3))) { jumps++; worst = Math.max(worst, moved === null ? 9999 : Math.abs(moved - step500)); }
        }
        check(jumps === 0, `${jumps} of 25 wheel steps jumped (worst ${Math.round(worst)} px)`);
        const a = await mark(); await app.open(other); await long(); await sleep(300); await still();
        const d = await where(a.text);
        check(d !== null && Math.abs(d - a.top) <= 8, `after switching the read row ${d === null ? 'is gone' : `moved ${Math.round(d - a.top)} px`}`);
        await app.key('mod+shift+l'); await sleep(400); await still();
        check((await gap()) <= 4, `Latest left a gap of ${await gap()}`);
      });
    }
    if (bad.length) throw new Error(`${bad.length} checks failed: ${bad.join(' | ')}`);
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
