import { z } from 'zod';

/** Wire types for the Toolbox. The catalogue itself stays in the app; this is what the page and the tool server see. */
export const ToolboxKind = z.enum(['server', 'skill', 'command', 'plugin']);
export const ToolboxHealthState = z.enum(['connected', 'failed', 'unchecked', 'off', 'remote']);

export const ToolboxAgentSwitch = z.object({ id: z.string(), name: z.string(), on: z.boolean() });
export const ToolboxItemView = z.object({
  id: z.string(),
  kind: ToolboxKind,
  name: z.string(),
  about: z.string(),
  sourceLabel: z.string(),
  scopeLabel: z.string(),
  enabled: z.boolean(),
  allAgents: z.boolean(),
  agents: z.array(ToolboxAgentSwitch),
  health: z.string(),
  healthState: ToolboxHealthState,
  tools: z.number().int().nonnegative(),
  notPortable: z.array(z.object({ kind: z.string(), reason: z.string() })),
  chatOff: z.boolean(),
  keysNote: z.string().nullable(),
  trusted: z.boolean().optional(),
  /** IDX-1335 (finding 6): the exact command and every argument a server runs (secret-looking values masked). Null for a remote server. */
  commandLine: z.string().nullable().optional(),
  /** A remote server's address (secret-looking parts masked). */
  address: z.string().optional(),
  /** The file the server was read from (`~/…` under home). Null for one added by hand. */
  sourceFile: z.string().nullable().optional(),
  powers: z.array(z.string()).optional(),
  worksWith: z.string().optional(),
  registryWarning: z.string().nullable().optional(),
  unpinned: z.string().nullable().optional(),
  confirm: z.string().nullable().optional(),
  secretStore: z.boolean().optional(),
  /** IDX-1477: this store may return values as text (the person turned it on; off by default). */
  secretValues: z.boolean().optional(),
});
export type ToolboxItemView = z.infer<typeof ToolboxItemView>;

export const ToolboxFound = z.object({
  key: z.string(),
  kind: z.enum(['server', 'skill', 'command', 'plugin', 'memory']),
  name: z.string(),
  about: z.string(),
  fromAgent: z.string(),
  agentName: z.string(),
  scopeLabel: z.string(),
  enabledThere: z.boolean(),
  /** IDX-1335: for a server, the command it would run and the file it came from. */
  commandLine: z.string().nullable().optional(),
  sourceFile: z.string().nullable().optional(),
  cloud: z.boolean().optional(),
  cloudNote: z.string().nullable().optional(),
});
export type ToolboxFound = z.infer<typeof ToolboxFound>;

export const ToolboxStatus = z.object({
  intro: z.string(),
  nextChat: z.string(),
  servers: z.array(ToolboxItemView),
  skills: z.array(ToolboxItemView),
  commands: z.array(ToolboxItemView),
  plugins: z.array(ToolboxItemView),
  found: z.array(ToolboxFound),
  problems: z.array(z.string()),
  agents: z.array(z.object({ id: z.string(), name: z.string(), how: z.string(), note: z.string() })),
  installed: z.array(z.string()).optional(),
  compat: z.array(z.object({
    id: z.string(),
    label: z.string(),
    cells: z.array(z.object({
      agent: z.string(),
      name: z.string(),
      how: z.enum(['Works natively', 'Works through the app', 'Not possible']),
      why: z.string(),
      here: z.boolean(),
    })),
  })).optional(),
  activity: z.array(z.object({ at: z.number(), agent: z.string(), tool: z.string(), item: z.string() })).optional(),
  /** IDX-1477: `kind` run = a tb_run_with_secret card (all its `names` and the exact `command`); `held` = the person's Bypass rule that matched it. */
  asks: z.array(z.object({
    id: z.string(), agent: z.string(), agentName: z.string(), secret: z.string(), chatId: z.string(),
    kind: z.enum(['check', 'run']).optional(), names: z.array(z.string()).optional(), command: z.string().optional(), held: z.string().optional(),
  })).optional(),
  canTrustImported: z.boolean().optional(),
});
export type ToolboxStatus = z.infer<typeof ToolboxStatus>;

export const ToolboxPreviewFile = z.object({
  file: z.string(),
  action: z.enum(['create', 'append', 'update', 'unchanged', 'blocked', 'link']),
  reason: z.string().optional(),
  removed: z.array(z.string()),
  added: z.array(z.string()),
});
export const ToolboxPreview = z.object({
  agent: z.string(),
  files: z.array(ToolboxPreviewFile),
  note: z.string(),
});
export type ToolboxPreview = z.infer<typeof ToolboxPreview>;

export const ToolboxBridgeTool = z.object({
  name: z.string(),
  title: z.string(),
  description: z.string(),
  readOnly: z.boolean(),
  args: z.enum(['skill', 'any', 'secret', 'runSecret']),
});
export type ToolboxBridgeTool = z.infer<typeof ToolboxBridgeTool>;

const Scope = z.object({
  scope: z.enum(['user', 'project']),
  projectId: z.string().min(1).max(64).optional(),
});

export const toolboxMethods = {
  'toolbox.status': { params: z.object({ chatId: z.string().min(1).max(128).optional() }), result: ToolboxStatus },
  'toolbox.scan': { params: z.object({}), result: ToolboxStatus },
  'toolbox.import': { params: z.object({ keys: z.array(z.string().min(1).max(300)).max(500) }), result: ToolboxStatus },
  'toolbox.add': {
    params: z.object({
      kind: z.enum(['server', 'skill', 'command']),
      name: z.string().min(1).max(64),
      about: z.string().max(280).optional(),
      scope: z.enum(['user', 'project']),
      projectId: z.string().min(1).max(64).optional(),
      command: z.string().min(1).max(500).optional(),
      args: z.array(z.string().max(500)).max(40).optional(),
      env: z.record(z.string().max(80), z.string().max(4_000)).optional(),
      url: z.string().max(500).optional(),
      body: z.string().max(100_000).optional(),
      text: z.string().max(20_000).optional(),
      store: z.boolean().optional(),
    }),
    result: ToolboxStatus,
  },
  'toolbox.set': {
    params: z.object({
      id: z.string().min(1).max(80),
      enabled: z.boolean().optional(),
      agent: z.string().min(1).max(32).optional(),
      on: z.boolean().optional(),
      all: z.boolean().optional(),
      chatId: z.string().min(1).max(128).optional(),
      chatOff: z.boolean().optional(),
      /** IDX-1477: a secret store only: let tb_secret return values as text. */
      secretValues: z.boolean().optional(),
    }),
    result: ToolboxStatus,
  },
  'toolbox.remove': { params: z.object({ id: z.string().min(1).max(80) }), result: ToolboxStatus },
  'toolbox.probe': { params: z.object({ id: z.string().min(1).max(80) }), result: ToolboxStatus },
  'toolbox.preview': { params: Scope.extend({ agent: z.string().min(1).max(32) }), result: ToolboxPreview },
  'toolbox.apply': { params: Scope.extend({ agent: z.string().min(1).max(32) }), result: ToolboxStatus },
  'toolbox.trust': { params: z.object({ id: z.string().min(1).max(80) }), result: ToolboxStatus },
  'toolbox.trustImported': { params: z.object({}), result: ToolboxStatus },
  'toolbox.secretDecide': {
    params: z.object({ id: z.string().min(1).max(80), decision: z.enum(['chat', 'always', 'never']) }),
    result: ToolboxStatus,
  },
  'toolbox.bridge': {
    params: z.object({ caller: z.string().min(1).max(128).optional(), callerToken: z.string().min(1).max(128).optional() }),
    result: z.object({ control: z.boolean(), tools: z.array(ToolboxBridgeTool) }),
  },
} as const;
