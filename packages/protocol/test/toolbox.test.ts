import { describe, expect, it } from 'vitest';
import { TOOLBOX, agentGetsGateway } from '../src/config-toolbox.js';
import {
  agentsForImport, assignSlugs, blockHasSecret, codexServerBlock, commandInserts, exposeTools, healthLine,
  mergeIncoming, parseCodexConfig, parseMcpDocument, parseOpenCodeDocument, parseSkillText, planMarked, toggleAgent,
  type ToolboxIncoming, type ToolboxItem,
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
    expect(items[0]!.agents).toMatchObject({ claude: true, grok: false, cursor: false });
    expect(items[0]!.future).toBe(false);
    expect(items[0]!.env).toEqual({ TOKEN: 'ref:TOKEN' });
    expect(JSON.stringify(items)).not.toContain('super-secret-value');
  });

  it('a second import of the same server does not switch other agents on', () => {
    const first = mergeIncoming([], [incoming()], seal, () => 'a').items;
    const second = mergeIncoming(first, [incoming({ fromAgent: 'grok', enabledThere: false })], seal, () => 'b');
    expect(second.merged).toBe(1);
    expect(second.items).toHaveLength(1);
    expect(second.items[0]!.agents).toMatchObject({ claude: true, grok: false });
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
    const claude = exposeTools([server, skill], 'claude', []);
    expect(claude.map((t) => t.name)).toEqual(['tb_skills_list', 'tb_skill_load', 'tb_ping__ping']);
    expect(exposeTools([server], 'grok', []).map((t) => t.name)).toEqual([]);
    expect(exposeTools([server, skill], 'claude', ['i1']).some((t) => t.name.includes('ping'))).toBe(false);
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

  it('health is a plain sentence', () => {
    expect(healthLine(item({ enabled: false }))).toBe('Off');
    expect(healthLine(item())).toBe('Connected · 1 tool');
    expect(healthLine(item({ health: { state: 'failed', tools: 0, error: 'The program was not found (nope).', at: 1 } }))).toContain('Could not connect');
  });
});
