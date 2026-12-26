import { describe, expect, it, vi } from 'vitest';
import { CHAT_FORK, DEFAULT_PERMISSION_MODE, MODEL_SWITCHER } from '#config';
import type { AccountUsage, ModelInfo } from '../../host/rpc';
import { makeProfile, makeProject, makeSession } from '../../test/fixtures';
import { createIdxStore } from '../../store/store';
import { createActions } from '../../store/actions';
import { createFakeHost } from '../../test/fakeHost';
import {
  agentGroups, autoResolvedValue, chipNameOf, compactRows, concreteChipLabel, limitShort, concreteModelLabel, isCurrentRow, effortShown, favouriteRows, groupResults, limitState, menuFor, modelInfoOf, moveHighlight, optionsFor, planSwitch,
  rowsOf, searchRows, shortcutOf, switchAccount,
} from './switcherModel';
import { HANDOVER } from '@idx/protocol/config-handover';
import { givenLines, splitCarried, withModels } from './carry';

/** ticket 1266: the one model picker's rules (pure) and the carried-chat flow. */

const NOW = Date.UTC(2026, 10, 21, 5, 0);
const when = (at: number) => `T+${Math.round((at - NOW) / 60_000)}m`;
const claude = makeProfile({ id: 'c1', label: 'Personal', provider: 'claude' });
const claude2 = makeProfile({ id: 'c2', label: 'Work', provider: 'claude' });
const gemini = makeProfile({ id: 'g1', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' });
const grok = makeProfile({ id: 'x1', label: 'Grok', provider: 'grok', kind: 'grok-default' } as never);
const agy = makeProfile({ id: 'agy', label: 'Agy', provider: 'gemini', kind: 'antigravity-default', env: { IDX_AGY_PERSONAL_CHAT_OFF: '••••' } } as never);
const usage = (windows: AccountUsage['windows']): AccountUsage => ({ accountId: 'c1', windows } as AccountUsage);
const m = (value: string, extra: Partial<ModelInfo> = {}): ModelInfo => ({ value, displayName: value, description: '', ...extra } as ModelInfo);
const claudeModels = [m('default', { displayName: 'Default', isDefault: true, supportsEffort: true }), m('opus', { displayName: 'Opus 5.5', supportsEffort: true, effortLevels: ['low', 'medium', 'high', 'max'] as never }), m('haiku', { displayName: 'Haiku 5.5' })];
const geminiModels = [m('gemini-2.5-pro', { displayName: 'Gemini 2.5 Pro' }), m('gemini-2.5-flash', { displayName: 'Gemini 2.5 Flash' })];

describe('limit state per account', () => {
  it('at the limit with its reset; near it; room in the tightest window with its reset; pay per use; nothing when nothing is known', () => {
    expect(limitState(claude, usage([{ id: 'five_hour', percent: 100, status: 'rejected', resetsAt: NOW + 90 * 60_000 } as never]), NOW, when)).toEqual({ tone: 'limited', text: MODEL_SWITCHER.copy.limit.limited('T+90m', '5-hour: limit reached'), percentUsed: 100 });
    expect(limitState(claude, usage([{ id: 'seven_day', percent: 91, resetsAt: NOW + 86_400_000 } as never]), NOW, when)).toMatchObject({ tone: 'near', text: MODEL_SWITCHER.copy.limit.left(9, 'Week', 'T+1440m') });
    // The tightest window is the one shown (the 5-hour window here), never a cut-off list of windows.
    expect(limitState(claude, usage([{ id: 'seven_day', percent: 21, resetsAt: NOW + 86_400_000 } as never, { id: 'five_hour', percent: 40, resetsAt: NOW + 60 * 60_000 } as never]), NOW, when)).toMatchObject({ tone: 'ok', text: MODEL_SWITCHER.copy.limit.left(60, '5-hour', 'T+60m') });
    expect(limitState(claude, undefined, NOW, when)).toEqual({ tone: 'none', text: '', unread: true }); // ticket 1340: a plan account with no reading is marked unread (ticket 1350: and its row shows no line for it)
    expect(limitState(gemini, undefined, NOW, when)).toEqual({ tone: 'none', text: '' });
    expect(limitState(makeProfile({ id: 'k', provider: 'gemini', kind: 'gemini-api-key' }), undefined, NOW, when)).toEqual({ tone: 'pay', text: MODEL_SWITCHER.copy.limit.payPerUse });
  });

  it('agents in rail order, several accounts under one agent, not-ready agents last', () => {
    const g = agentGroups([grok, gemini, claude2, claude], {}, ['grok'], NOW, when);
    expect(g.map((x) => x.agent)).toEqual(['claude', 'gemini', 'grok']);
    expect(g[0]!.accounts.map((a) => a.id)).toEqual(['c2', 'c1']);
    expect(g.at(-1)).toMatchObject({ agent: 'grok', ready: false });
  });
});

describe('rows, search, favourites, shortcuts', () => {
  const ac = switchAccount(claude, undefined, NOW, when);
  const ag = switchAccount(gemini, undefined, NOW, when);
  const rc = rowsOf(ac, menuFor(ac, claudeModels));
  const rg = rowsOf(ag, menuFor(ag, geminiModels));
  const all = [...rc, ...rg];

  it('names come from the listed models, never a fixed list; Auto is the first row of each account', () => {
    expect(rc[0]!.auto).toBe(true);
    expect(rc.map((r) => r.label)).toContain('Opus 5.5');
    expect(rg.map((r) => r.value)).toEqual(expect.arrayContaining(['gemini-2.5-pro', 'gemini-2.5-flash']));
  });

  it('search looks across every agent; a name that starts with the words ranks first; every word must match', () => {
    expect(searchRows(all, 'flash').map((r) => r.value)).toEqual(['gemini-2.5-flash']);
    expect(searchRows(all, 'gemini pro').filter((r) => !r.auto).map((r) => r.value)).toEqual(['gemini-2.5-pro']);
    expect(searchRows(all, 'claude').every((r) => r.agent === 'claude')).toBe(true);
    expect(searchRows(all, 'nothing-like-this')).toEqual([]);
    // IDX-1370: groups follow the best match (an id hit beats a name-only hit of the same tier), each agent once.
    const grouped = groupResults(searchRows(all, '5'), () => false);
    expect([...grouped.map((s) => s.label)].sort()).toEqual(['Claude', 'Gemini']);
  });

  it('favourites are per CLI: each agent\'s own stars, under the account in front for it', () => {
    const groups = agentGroups([claude, gemini], {}, [], NOW, when);
    const fav = favouriteRows(new Map([['c1', rc], ['g1', rg]]), groups, { claude: ['opus', 'gemini-2.5-pro'], gemini: ['gemini-2.5-pro', 'opus'] }, 'c1');
    expect(fav.map((r) => r.key)).toEqual(['c1:opus', 'g1:gemini-2.5-pro']); // a model id starred under the other CLI never shows here
  });

  it('⌘1–⌘9 label only the first nine rows; arrows move and stop at the ends', () => {
    expect(shortcutOf(0)).toBe('⌘1');
    expect(shortcutOf(8)).toBe('⌘9');
    expect(shortcutOf(9)).toBeNull();
    expect(moveHighlight(all, null, 1)).toBe(all[0]!.key);
    expect(moveHighlight(all, all.at(-1)!.key, 1)).toBe(all.at(-1)!.key);
    expect(moveHighlight(all, all[1]!.key, -1)).toBe(all[0]!.key);
  });
});

describe('options follow the highlighted model', () => {
  it('each model shows its own levels at once; a model without effort shows nothing; an agent without effort says why', () => {
    const opus = optionsFor('claude', claudeModels[1], true);
    expect(opus.kind === 'effort' && opus.levels.map((l) => l.id)).toEqual(['low', 'medium', 'high', 'max']);
    expect(optionsFor('claude', claudeModels[2], true)).toEqual({ kind: 'none' });
    expect(optionsFor('gemini', geminiModels[0], true).kind).toBe('unavailable');
  });

  it('the saved level shows only when this model lists it, else Default (never invented)', () => {
    const opus = optionsFor('claude', claudeModels[1], true);
    expect(effortShown(opus, 'max')).toBe('max');
    expect(effortShown(opus, 'xhigh')).toBeUndefined();
    expect(effortShown({ kind: 'none' }, 'max')).toBeUndefined();
  });

  it('Auto resolves to the agent default model for its options', () => {
    const ac = switchAccount(claude, undefined, NOW, when);
    expect(modelInfoOf(rowsOf(ac, menuFor(ac, claudeModels))[0], claudeModels)?.value).toBe('default');
  });
});

describe('what a pick does', () => {
  const base = { hasChat: true, currentAccountId: 'c1', currentAgent: 'claude' as const, ready: true, hasMessages: true };
  it('in place, another account, carry to another agent, or refused with the reason', () => {
    expect(planSwitch({ ...base, hasChat: false, currentAccountId: null, target: switchAccount(gemini, undefined, NOW, when) })).toEqual({ kind: 'draft' });
    expect(planSwitch({ ...base, target: switchAccount(claude, undefined, NOW, when) })).toEqual({ kind: 'same' });
    expect(planSwitch({ ...base, target: switchAccount(claude2, undefined, NOW, when) })).toEqual({ kind: 'account' });
    expect(planSwitch({ ...base, target: switchAccount(gemini, undefined, NOW, when) })).toEqual({ kind: 'carry' });
    expect(planSwitch({ ...base, target: switchAccount(agy, undefined, NOW, when) }).kind).toBe('blocked');
    expect(planSwitch({ ...base, ready: false, target: switchAccount(grok, undefined, NOW, when) })).toEqual({ kind: 'blocked', reason: MODEL_SWITCHER.copy.cannot.notReady('Grok') });
    expect(planSwitch({ ...base, hasMessages: false, target: switchAccount(gemini, undefined, NOW, when) })).toEqual({ kind: 'blocked', reason: MODEL_SWITCHER.copy.cannot.nothingYet });
  });

  it('two added agents are separate picks: the same agent changes account, a different one carries the chat', () => {
    const added = makeProfile({ id: 'a1', label: 'Agoragentic', provider: 'acp', kind: 'acp', config: { acpAgentId: 'agoragentic-acp', acpName: 'Agoragentic', acpMark: 'Ag' } });
    const extra = makeProfile({ id: 'a2', label: 'Other', provider: 'acp', kind: 'acp-home', config: { acpAgentId: 'agoragentic-acp', acpName: 'Agoragentic', acpMark: 'Ag' } });
    const other = makeProfile({ id: 'b1', label: 'Cline', provider: 'acp', kind: 'acp', config: { acpAgentId: 'cline', acpName: 'Cline', acpMark: 'Ci' } });
    const groups = agentGroups([claude, added, extra, other], {}, [], NOW, when).filter((g) => g.agent === 'acp');
    expect(groups.map((g) => g.acpId)).toEqual(['agoragentic-acp', 'cline']);
    expect(groups[0]!.accounts.map((a) => a.id)).toEqual(['a1', 'a2']);
    expect(groups[0]!.mark).toBe('Ag');
    const here = { hasChat: true, currentAccountId: 'a1', currentAgent: 'acp' as const, currentAcpId: 'agoragentic-acp', ready: true, hasMessages: true };
    expect(planSwitch({ ...here, target: switchAccount(extra, undefined, NOW, when) })).toEqual({ kind: 'account' });
    expect(planSwitch({ ...here, target: switchAccount(other, undefined, NOW, when) }).kind).toBe('carry');
    const menu = menuFor(switchAccount(other, undefined, NOW, when), [m('m1', { displayName: 'Listed by the agent' })]);
    expect(menu.providerLabel).toBe('Cline');
    expect(menu.auto.description).toBe('Cline picks its own model.');
    expect(menu.rows.map((r) => r.label)).toEqual(['Listed by the agent']);
    expect(JSON.stringify(menu)).not.toContain('Claude');
  });

});

describe('carried chat', () => {
  const pack = `${CHAT_FORK.copy.pack.heading('Claude', 'Fix the build', 'chat-1')}\n${CHAT_FORK.copy.pack.modelThere('fam-s')}\nIts full transcript: /t.jsonl\n\n## ${CHAT_FORK.copy.pack.turns}\n${CHAT_FORK.copy.pack.omitted(1)}\n${CHAT_FORK.copy.pack.omittedItem(1, 'first ask')}\n\nMe: second\nReply: done\n\n${CHAT_FORK.copy.pack.next}`;

  it('splits the carried part from what was asked; an ordinary message is not carried', () => {
    const p = splitCarried(`${pack}\nnow add tests`);
    expect(p).toMatchObject({ request: 'now add tests', cli: 'Claude', title: 'Fix the build', parentId: 'chat-1', exchanges: 1, listed: 1, model: 'fam-s', turns: [{ ask: 'second', replies: ['done'] }] });
    expect(p!.pack.endsWith(CHAT_FORK.copy.pack.next)).toBe(true);
    expect(splitCarried('just a message')).toBeNull();
  });



describe('what the divider says was sent', () => {
  const head = CHAT_FORK.copy.pack.heading('Claude', 'Fix the build', 's1');
  const pack = `${head}\n${HANDOVER.copy.pictureSent('dot.png')}\n${HANDOVER.copy.fileSent('keep.txt')}\n@/tmp/keep.txt\n\n## ${CHAT_FORK.copy.pack.turns}\nMe: second\nReply: done\n\n${CHAT_FORK.copy.pack.next}`;

  it('names a picture as sent only when that picture is on the message', () => {
    expect(givenLines(pack, []).join('\n')).toContain(HANDOVER.copy.given.pictureNot('dot.png'));
    expect(givenLines(pack, []).join('\n')).not.toContain(HANDOVER.copy.given.pictureSent('dot.png'));
    expect(givenLines(pack, ['/tmp/dot.png']).join('\n')).toContain(HANDOVER.copy.given.pictureSent('dot.png'));
    expect(givenLines(pack, ['/tmp/other.png']).join('\n')).toContain(HANDOVER.copy.given.pictureNot('dot.png'));
    const named = `${head}\n${CHAT_FORK.copy.pack.pictures(2)}\n\n${CHAT_FORK.copy.pack.next}`;
    const words = givenLines(named, ['/tmp/dot.png']).join('\n');
    expect(words).toContain(HANDOVER.copy.given.pictureNamed);
    expect(words).not.toContain(HANDOVER.copy.given.pictureSent('dot.png'));
    expect(words).not.toMatch(/Context only|Next:/);
  });

  it('names a file as sent only when the message carries its path', () => {
    expect(givenLines(pack, []).join('\n')).toContain(HANDOVER.copy.given.fileSent('keep.txt'));
    const dropped = pack.replace('@/tmp/keep.txt', '');
    expect(givenLines(dropped, []).join('\n')).toContain(HANDOVER.copy.given.fileNot('keep.txt'));
    expect(givenLines(dropped, []).join('\n')).not.toContain(HANDOVER.copy.given.fileSent('keep.txt'));
  });
});

describe('ticket 1266: models by name in the hand-over', () => {
  it('the pack carries both models by display name; the line reads them back after a restart', () => {
    const base = `${CHAT_FORK.copy.pack.heading('Gemini', 'Hi', 'p1')}\n${CHAT_FORK.copy.pack.modelThere('gemini-3.8-flash')}\n${CHAT_FORK.copy.pack.noTranscript}\n\n${CHAT_FORK.copy.pack.next}`;
    const named = withModels(base, 'Gemini 3.8 Flash', { cli: 'Grok', model: 'Grok 4.7' });
    expect(named.split('\n').filter((l) => l.startsWith('Model there:'))).toHaveLength(1);
    expect(splitCarried(`${named}\nhi`)).toMatchObject({ model: 'Gemini 3.8 Flash', toCli: 'Grok', toModel: 'Grok 4.7', request: 'hi', parentId: 'p1' });
  });
  it('a default pick is named by what it resolves to, never "Default model" or a raw id', () => {
    const ac = switchAccount(claude, undefined, NOW, when);
    const menu = menuFor(ac, [m('default', { displayName: 'Default (recommended)', isDefault: true, resolvedModel: 'fam-s' } as never), m('fam-s', { displayName: 'Fam S 5.5' })]);
    expect(concreteModelLabel('default', menu, [m('default', { displayName: 'Default (recommended)', isDefault: true, resolvedModel: 'fam-s' } as never), m('fam-s', { displayName: 'Fam S 5.5' })])).toBe('Fam S 5.5');
    expect(concreteModelLabel('default', menu, [], 'fam-s')).not.toMatch(/Default/);
  });
});

describe('ticket 1266: a carried message is never drawn as text', () => {
  it('the first wording of the heading is still read as a hand-over; a pack without its closing line is all pack', () => {
    const legacy = 'Hand-off from a Gemini chat \u201CHi\u201D (IDX chat id 230c559f). Continue the work here; that chat is kept.\nModel there: gemini-3.8-flash.\n\nNext:\nhi';
    expect(splitCarried(legacy)).toMatchObject({ cli: 'Gemini', title: 'Hi', parentId: '230c559f', request: 'hi', model: 'gemini-3.8-flash' });
    const cut = `${CHAT_FORK.copy.pack.heading('Grok', 'Hi', 'p2')}\n## ${CHAT_FORK.copy.pack.turns}\nMe: a`;
    expect(splitCarried(cut)).toMatchObject({ request: '', parentId: 'p2' });
  });
});
});

describe('IDX-1259: a chat on the default names its real model', () => {
  const menu = menuFor({ provider: 'claude' }, claudeModels);
  it('the chip never reads Default model: the answered model, else the agent', () => {
    expect(concreteChipLabel('default', menu, claudeModels, 'opus')).toBe('Opus 5.5');
    expect(concreteChipLabel('default', menu, [], null)).not.toMatch(/Default model/);
  });
  it('the tick moves to the row the default runs; with no such row it stays on Default', () => {
    expect(autoResolvedValue(menu, claudeModels, 'opus')).toBe('opus');
    expect(autoResolvedValue(menu, claudeModels, null)).toBeNull();
    const rows = rowsOf({ id: 'c1', agent: 'claude', cliName: 'Claude', label: 'Personal' } as never, menu);
    const auto = rows.find((r) => r.auto)!;
    const opus = rows.find((r) => r.value === 'opus')!;
    expect(isCurrentRow(opus, 'c1', 'default', menu, 'opus')).toBe(true);
    expect(isCurrentRow(auto, 'c1', 'default', menu, 'opus')).toBe(false);
    expect(isCurrentRow(auto, 'c1', 'default', menu, null)).toBe(true);
    expect(isCurrentRow(opus, 'c1', 'haiku', menu, null)).toBe(false);
  });
});

describe('v5: the model chip always has a name', () => {
  const menu = menuFor({ provider: 'claude' }, claudeModels);
  it('the chat\'s model, else the name the default resolves to, else the agent: never blank, never a raw id', () => {
    expect(chipNameOf({ current: 'opus', menu, models: claudeModels, agentName: 'Claude' })).toBe('Opus 5.5');
    expect(chipNameOf({ current: 'default', menu, models: claudeModels, answered: 'opus', agentName: 'Claude' })).toBe('Opus 5.5');
    // The list is not read yet, or the default names nothing: what a press does (tickets 1804, 2048), not the agent's name again.
    expect(chipNameOf({ current: 'default', menu: menuFor({ provider: 'claude' }, []), models: [], agentName: 'Claude' })).toBe('Choose model');
    expect(chipNameOf({ current: null, menu: menuFor({ provider: 'claude' }, []), models: [], agentName: 'Claude' })).toBe('Choose model');
    for (const current of ['default', 'opus', null, '', 'not-in-the-list-9']) {
      const name = chipNameOf({ current, menu: menuFor({ provider: 'claude' }, []), models: [], agentName: 'Claude' });
      expect(name.trim()).not.toBe('');
      expect(name).not.toMatch(/Default model|not-in-the-list/);
    }
  });
});

describe('v5: the limit at the right of an agent row, and the few models a panel opens on', () => {
  it('short limits: "22% left" is amber under 30% left, "pay per use", "Limit reached"; no reading says nothing', () => {
    expect(limitShort({ tone: 'near', text: '', percentUsed: 78 })).toEqual({ text: '22% left', hot: true });
    expect(limitShort({ tone: 'ok', text: '', percentUsed: 1 })).toEqual({ text: '99% left', hot: false });
    expect(limitShort({ tone: 'pay', text: 'Pay per use' })).toEqual({ text: 'pay per use', hot: false });
    expect(limitShort({ tone: 'limited', text: 'Limit reached', percentUsed: 100 })).toEqual({ text: 'Limit reached', hot: true });
    expect(limitShort({ tone: 'none', text: '' })).toEqual({ text: '', hot: false });
  });
  it('a long list opens on the newest of each family (the model in use always among them)', () => {
    const list = [...claudeModels, ...['a', 'b', 'c', 'd'].map((x) => ({ value: `old-${x}`, displayName: `Old ${x}`, description: '' }))] as never;
    const m = menuFor({ provider: 'claude' }, list);
    const rows = rowsOf({ id: 'c1', agent: 'claude', cliName: 'Claude', label: 'Personal' } as never, m);
    const few = compactRows(rows, m, () => false);
    expect(few.length).toBeLessThanOrEqual(rows.length);
    const old = rows.find((r) => r.value === 'old-c')!;
    expect(compactRows(rows, m, (r) => r === old)).toContain(old);
  });
  it('ticket 1699: the opening view also shows models of a provider the person set up (Venice), not only the newest few', () => {
    const own = ['Big Pickle', 'Flint', 'Hy4', 'Iceman', 'Muse'].map((n) => ({ value: `opencode/${n.toLowerCase()}-free`, displayName: `OpenCode/${n} Free`, description: '' }));
    const ven = ['alpha', 'beta', 'gamma', 'delta'].map((n) => ({ value: `venice/${n}`, displayName: `Venice/${n}`, description: '' }));
    const m = menuFor({ provider: 'opencode' }, [...own, ...ven] as never);
    const rows = rowsOf({ id: 'o1', agent: 'opencode', cliName: 'OpenCode', label: 'OpenCode' } as never, m);
    const few = compactRows(rows, m, () => false).map((r) => r.value);
    expect(few.filter((v) => v.startsWith('venice/'))).toHaveLength(2);
    expect(few.length).toBeLessThan(rows.length);
  });
});
