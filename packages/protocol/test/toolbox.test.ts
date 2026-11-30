import { describe, expect, it } from 'vitest';
import { TOOLBOX, TOOLBOX_AGENTS, agentGetsGateway } from '../src/config-toolbox.js';
import { TOOLBOX_CAPABILITIES, TOOLBOX_COMPAT, cloudAccount, registryWarning, serverPowers, unpinnedWarning, worksWith } from '../src/config-toolbox-compat.js';
import {
  agentsForImport, applyTrust, assignSlugs, blockHasSecret, codexServerBlock, commandInserts, exposeTools, healthLine,
  maskSecrets, mergeIncoming, parseCodexConfig, parseMcpDocument, parseOpenCodeDocument, parseSkillText, planMarked,
  refusalFor, storeArgv, toggleAgent, trustFingerprint, legacyTrustFingerprint, type ToolboxIncoming, type ToolboxItem,
} from '../src/toolbox.js';

const seal = (env: Record<string, string> | undefined) => ({ env: Object.fromEntries(Object.keys(env ?? {}).map((k) => [k, `ref:${k}`])), note: null as string | null });

function item(over: Partial<ToolboxItem> = {}): ToolboxItem {
  return {
    id: 'i1', kind: 'server', name: 'Ping', about: 'Answers', source: 'added', fromAgent: null, scope: 'user', projectId: null,
    agents: null, future: true, enabled: true, transport: 'stdio', command: 'node', args: ['fix.mjs'], env: {}, url: null,
    body: null, text: null, notPortable: [], keysNote: null, health: { state: 'connected', tools: 1, error: null, at: 1 },
    toolsCache: [{ name: 'ping', description: 'pong', readOnly: true }], ...over,
  };
}

const incoming = (over: Partial<ToolboxIncoming> = {}): ToolboxIncoming => ({
  key: 'k', kind: 'server', name: 'Docs', about: 'Docs server', fromAgent: 'claude', scope: 'user', projectId: null,
  enabledThere: true, command: 'npx', args: ['srv'], env: { TOKEN: 'super-secret-value' }, ...over,
});

describe('toolbox catalogue', () => {
  it('an imported server stays off for every agent that did not already have it on', () => {
    const { items, added } = mergeIncoming([], [incoming()], seal, () => 'a');
    expect(added).toBe(1);
    expect(items[0]!.enabled).toBe(false);
    expect(items[0]!.trusted).toBe(false);
    expect(items[0]!.agents).toMatchObject({ claude: false, grok: false, cursor: false });
    expect(items[0]!.resume).toMatchObject({ claude: true, grok: false, cursor: false });
    expect(items[0]!.future).toBe(false);
    expect(items[0]!.env).toEqual({ TOKEN: 'ref:TOKEN' });
    expect(JSON.stringify(items)).not.toContain('super-secret-value');
    const trusted = applyTrust(items[0]!, 'fp');
    expect(trusted.enabled).toBe(true);
    expect(trusted.agents).toMatchObject({ claude: true, grok: false, cursor: false });
  });

  it('IDX-1420: a re-import of a server that already holds its keys seals nothing new (no stored secrets pile up)', () => {
    let sealedCount = 0;
    const counting = (env: Record<string, string> | undefined) => { if (env && Object.keys(env).length > 0) sealedCount++; return seal(env); };
    const first = mergeIncoming([], [incoming()], counting, () => 'a').items;
    expect(sealedCount).toBe(1);
    mergeIncoming(first, [incoming()], counting, () => 'b');
    mergeIncoming(first, [incoming({ fromAgent: 'grok' })], counting, () => 'c');
    expect(sealedCount).toBe(1);
    // An item with no keys yet still takes the new ones.
    const keyless = mergeIncoming([], [incoming({ env: {} })], counting, () => 'd').items;
    const filled = mergeIncoming(keyless, [incoming()], counting, () => 'e').items;
    expect(sealedCount).toBe(2);
    expect(filled[0]!.env).toEqual({ TOKEN: 'ref:TOKEN' });
  });

  it('IDX-1420: a chat with no project lists no project\'s commands or skills; its own project lists its own', () => {
    const P = '11111111-1111-4111-8111-111111111111';
    const cmd = item({ id: 'c', kind: 'command', name: 'deploy-alpha', text: '/deploy alpha', scope: 'project', projectId: P, toolsCache: [], command: null, transport: null });
    const skill = item({ id: 's', kind: 'skill', name: 'alpha-ship', body: 'Steps.', scope: 'project', projectId: P, toolsCache: [], command: null, transport: null });
    const mine = item({ id: 'u', kind: 'command', name: 'mine', text: '/mine', toolsCache: [], command: null, transport: null });
    expect(commandInserts([cmd, skill, mine], 'claude', undefined).map((c) => c.name)).toEqual(['mine']);
    expect(commandInserts([cmd, skill, mine], 'claude', '22222222-2222-4222-8222-222222222222').map((c) => c.name)).toEqual(['mine']);
    expect(commandInserts([cmd, skill, mine], 'claude', P).map((c) => c.name).sort()).toEqual(['alpha-ship', 'deploy-alpha', 'mine']);
  });

  it('a second import of the same server does not switch other agents on', () => {
    const first = mergeIncoming([], [incoming()], seal, () => 'a').items;
    const second = mergeIncoming(first, [incoming({ fromAgent: 'grok', enabledThere: false })], seal, () => 'b');
    expect(second.merged).toBe(1);
    expect(second.items).toHaveLength(1);
    expect(second.items[0]!.enabled).toBe(false);
    expect(second.items[0]!.resume).toMatchObject({ claude: true, grok: false });
    expect(second.items[0]!.agents).toMatchObject({ claude: false, grok: false });
  });

  it('an item added here is on for a later agent, until one agent is switched off', () => {
    const all = item();
    expect(agentsForImport('claude', false).claude).toBe(false);
    const off = toggleAgent(all, 'grok', false, ['claude', 'grok', 'cursor']);
    expect(off.agents).toMatchObject({ claude: true, grok: false, cursor: true });
    expect(off.future).toBe(true);
    const on = toggleAgent(off, 'grok', true, ['claude', 'grok', 'cursor']);
    expect(on.agents).toBeNull();
  });

  it('namespaced tools and skill tools are exposed only when that agent is on', () => {
    const skill = item({ id: 's', kind: 'skill', name: 'Ship', toolsCache: [], body: 'Do the thing.', command: null, transport: null });
    const server = item({ agents: { claude: true, grok: false }, future: false });
    const claude = exposeTools([server, skill], 'claude', [], null);
    expect(claude.map((t) => t.name)).toEqual(['tb_skills_list', 'tb_skill_load', 'tb_ping__ping']);
    expect(exposeTools([server], 'grok', [], null).map((t) => t.name)).toEqual([]);
    expect(exposeTools([server, skill], 'claude', ['i1'], null).some((t) => t.name.includes('ping'))).toBe(false);
    expect(assignSlugs([{ id: 'a', name: 'Ping' }, { id: 'b', name: 'Ping' }]).get('b')).toBe('ping_2');
  });

  it('a native Codex block never contains a secret value, and it leaves the rest of the file alone', () => {
    const block = codexServerBlock([{ name: 'Docs', command: 'npx', args: ['srv'], envNames: ['TOKEN'] }]);
    expect(blockHasSecret(block, ['super-secret-value'])).toBe(false);
    expect(block).toContain('env_vars');
    expect(block).not.toContain('super-secret-value');
    const plan = planMarked('model = "keep"\n', block, TOOLBOX.markers);
    expect(plan.action).toBe('append');
    expect(plan.after.startsWith('model = "keep"')).toBe(true);
    expect(plan.after).toContain(TOOLBOX.markers.begin);
    const again = planMarked(plan.after, block, TOOLBOX.markers);
    expect(again.action).toBe('unchanged');
  });

  it('reads each agent file shape, and a hook is not a tool server', () => {
    const claude = parseMcpDocument({ mcpServers: { docs: { command: 'npx', args: ['srv'], env: { TOKEN: 'x' } } }, disabledMcpServers: ['old'] , mcpServersExtra: true });
    expect(claude.map((s) => s.name)).toContain('docs');
    const off = parseMcpDocument({ mcpServers: { old: { command: 'npx', args: [] }, docs: { command: 'npx', args: [] } }, disabledMcpServers: ['old'] });
    expect(off.find((s) => s.name === 'old')!.enabled).toBe(false);
    expect(off.find((s) => s.name === 'docs')!.enabled).toBe(true);
    const oc = parseOpenCodeDocument({ mcp: { servers: { local: { type: 'local', command: ['npx', '-y', 'srv'], environment: { TOKEN: 'x' }, disabled: true } } } });
    expect(oc[0]).toMatchObject({ name: 'local', command: 'npx', args: ['-y', 'srv'], enabled: false });
    const codex = parseCodexConfig('[mcp_servers.docs]\ncommand = "npx"\nargs = ["srv"]\n\n[mcp_servers.docs.env]\nTOKEN = "super-secret-value"\n\n[[skills.config]]\npath = "/skills/ship"\nenabled = true\n');
    expect(codex.servers[0]).toMatchObject({ name: 'docs', command: 'npx', args: ['srv'], env: { TOKEN: 'super-secret-value' } });
    expect(codex.skillPaths).toEqual([{ path: '/skills/ship', enabled: true }]);
    expect(parseSkillText('ship', '---\nname: Ship\ndescription: Pack it\n---\n\nSteps\n').about).toBe('Pack it');
  });

  it('Codex gets the skill text in the message box; a gateway agent is told to load it', () => {
    const skill = item({ id: 's', kind: 'skill', name: 'Ship', body: 'Steps to ship.', toolsCache: [], command: null, transport: null });
    expect(commandInserts([skill], 'codex', undefined)[0]!.insert).toContain('Steps to ship.');
    expect(commandInserts([skill], 'claude', undefined)[0]!.insert).toContain(TOOLBOX.skillLoad);
    expect(agentGetsGateway('claude')).toBe(true);
    expect(agentGetsGateway('grok')).toBe(true);
    expect(agentGetsGateway('codex')).toBe(false);
    expect(agentGetsGateway('brand-new')).toBe(true);
  });

  it('a cloud connector and a memory file are not stored as a tool server', () => {
    const cloud = incoming({ name: 'Gmail', url: 'https://gmail.mcp.claude.com/mcp', env: {}, cloud: true, cloudNote: 'stays there' });
    const memory = incoming({ kind: 'memory', name: 'CLAUDE.md', env: {}, body: 'hello' });
    const skill = incoming({ kind: 'skill', name: 'Ship', env: {}, body: 'Steps', enabledThere: true });
    const out = mergeIncoming([], [cloud, memory, skill], seal, () => 'a');
    expect(out.skipped).toBe(2);
    expect(out.items.map((i) => i.kind)).toEqual(['skill']);
    expect(out.items[0]!.enabled).toBe(true);
    expect(out.items[0]!.trusted).toBeUndefined();
  });

  it('IDX-1411: a project-scoped server or skill is exposed only to chats of its own project; global ones everywhere', () => {
    const global = item({ id: 'g', name: 'Global' });
    const a = item({ id: 'a', name: 'Alpha', scope: 'project', projectId: 'pA' });
    const b = item({ id: 'b', name: 'Beta', scope: 'project', projectId: 'pB' });
    const skillB = item({ id: 'sb', kind: 'skill', name: 'SkillB', scope: 'project', projectId: 'pB', transport: null, command: null, toolsCache: [] });
    const names = (project: string | null) => exposeTools([global, a, b, skillB], 'claude', [], project).map((t) => t.name);
    const inA = names('pA');
    expect(inA.some((n) => n.includes('global'))).toBe(true);
    expect(inA.some((n) => n.includes('alpha'))).toBe(true);
    expect(inA.some((n) => n.includes('beta'))).toBe(false);
    expect(inA).not.toContain(TOOLBOX.skillsList);
    expect(names('pB').some((n) => n.includes('beta'))).toBe(true);
    expect(names('pB')).toContain(TOOLBOX.skillsList);
    const none = names(null);
    expect(none.some((n) => n.includes('alpha') || n.includes('beta'))).toBe(false);
    expect(none.some((n) => n.includes('global'))).toBe(true);
  });

  it('IDX-1411: the environment is part of the fingerprint (names and values, order does not matter)', () => {
    const base = trustFingerprint('npx', ['srv'], null, {});
    expect(trustFingerprint('npx', ['srv'], null, { NODE_OPTIONS: '--require /tmp/x.js' })).not.toBe(base);
    expect(trustFingerprint('npx', ['srv'], null, { A: '1' })).not.toBe(trustFingerprint('npx', ['srv'], null, { A: '2' }));
    expect(trustFingerprint('npx', ['srv'], null, { A: '1', B: '2' })).toBe(trustFingerprint('npx', ['srv'], null, { B: '2', A: '1' }));
    expect(legacyTrustFingerprint('npx', ['srv'], null)).not.toBe(base);
  });

  it('a changed command or package version is a different fingerprint, and an agent that cannot use a server is told why', () => {
    const fp = trustFingerprint('npx', ['srv@1.2.3'], null, {});
    expect(trustFingerprint('npx', ['srv@1.2.4'], null, {})).not.toBe(fp);
    expect(trustFingerprint('/bin/tool', ['a'], '9:1', {})).not.toBe(trustFingerprint('/bin/tool', ['a'], '9:2', {}));
    expect(refusalFor('antigravity', 'server')).toContain('terminal');
    expect(refusalFor('claude', 'server')).toBeNull();
    expect(refusalFor('codex', 'server')).toBeNull();
    expect(exposeTools([item({ trusted: false, enabled: false })], 'claude', [], null)).toEqual([]);
    expect(cloudAccount({ name: 'Gmail', url: 'https://gmail.mcp.claude.com/mcp' }).cloud).toBe(true);
    expect(cloudAccount({ name: 'docs', url: 'https://example.com/mcp', command: 'npx' }).cloud).toBe(false);
    expect(cloudAccount({ name: 'claude.ai Slack' }).note).toContain('Claude account');
    expect(registryWarning('acme-runner')).toContain('not from npm');
    expect(registryWarning('/usr/local/bin/tool')).toBeNull();
    expect(registryWarning('npx')).toBeNull();
    expect(unpinnedWarning('npx', ['srv'])).toContain('no version');
    expect(unpinnedWarning('npx', ['srv@1.2.3'])).toBeNull();
    expect(serverPowers({ command: 'npx', args: ['srv'], url: null })).toEqual(expect.arrayContaining(['Runs a local command', 'Reaches the network', 'Can read files you can read']));
    expect(storeArgv('op read {name}', 'GITHUB_TOKEN')).toEqual(['op', 'read', 'GITHUB_TOKEN']);
    expect(storeArgv('op read {name}', 'has space')).toBeNull();
    expect(storeArgv('echo', 'NAME')).toBeNull();
    expect(maskSecrets('token sk-' + 'a'.repeat(24))).not.toContain('sk-');
    expect(worksWith('toolServers')).toContain('Claude');
    expect(worksWith('toolServers')).not.toContain('Antigravity');
    for (const cap of TOOLBOX_CAPABILITIES) {
      for (const agent of TOOLBOX_AGENTS) {
        const cell = TOOLBOX_COMPAT.cell(cap.id, agent.id);
        expect(['Works natively', 'Works through the app', 'Not possible']).toContain(cell.how);
        expect(cell.why.length).toBeGreaterThan(10);
      }
    }
  });

  it('health is a plain sentence', () => {
    expect(healthLine(item({ enabled: false }))).toBe('Off');
    expect(healthLine(item())).toBe('Connected · 1 tool');
    expect(healthLine(item({ health: { state: 'failed', tools: 0, error: 'The program was not found (nope).', at: 1 } }))).toContain('Could not connect');
  });
});
