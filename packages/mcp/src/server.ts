import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { CLI_BRIDGE, PRODUCT_NAME } from '@idx/protocol/config';
import { z } from 'zod';

/** Asks the app to run one tool. The app (the host) checks every switch and the allow-list; this process only forwards. */
export type BridgeCall = (tool: string, args: Record<string, unknown>) => Promise<{ ok: true; data: unknown } | { ok: false; error: string }>;

const help = (name: string): string => CLI_BRIDGE.tools.find((t) => t.name === name)?.help ?? name;

/** Ticket 831: the stdio server. Exactly the tools in `CLI_BRIDGE.tools`; none approves, answers, sends or starts anything. */
export function createBridgeServer(call: BridgeCall, version: string): McpServer {
  const server = new McpServer({ name: CLI_BRIDGE.serverName, version, title: PRODUCT_NAME });
  const run = async (tool: string, args: Record<string, unknown>) => {
    try {
      const r = await call(tool, args);
      return r.ok
        ? { content: [{ type: 'text' as const, text: JSON.stringify(r.data, null, 2) }] }
        : { isError: true, content: [{ type: 'text' as const, text: r.error }] };
    } catch (err) {
      return { isError: true, content: [{ type: 'text' as const, text: err instanceof Error ? err.message : String(err) }] };
    }
  };
  const key = z.string().min(1).max(CLI_BRIDGE.idMaxChars).describe('Setting key from idx_settings_list.');
  server.registerTool('idx_about', { description: help('idx_about'), annotations: { readOnlyHint: true } }, () => run('idx_about', {}));
  server.registerTool('idx_status', { description: help('idx_status'), annotations: { readOnlyHint: true } }, () => run('idx_status', {}));
  server.registerTool('idx_settings_list', { description: help('idx_settings_list'), annotations: { readOnlyHint: true } }, () => run('idx_settings_list', {}));
  server.registerTool('idx_settings_get', { description: help('idx_settings_get'), inputSchema: { key }, annotations: { readOnlyHint: true } }, ({ key: k }) => run('idx_settings_get', { key: k }));
  server.registerTool('idx_settings_set', {
    description: help('idx_settings_set'),
    inputSchema: { key, value: z.union([z.boolean(), z.number().int()]).describe('true/false for a switch, a whole number otherwise.') },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  }, ({ key: k, value }) => run('idx_settings_set', { key: k, value }));
  return server;
}
