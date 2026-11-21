import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { CLI_BRIDGE, PRODUCT_NAME } from '@idx/protocol/config';
import { CONTROL_TOOLS, type ControlTool } from '@idx/protocol/control-tools';
import { z } from 'zod';

/** A refusal from the app: plain words, plus a stable code an agent can branch on (IDX-932). */
export type BridgeRefusal = { ok: false; error: string; code?: string | undefined; retryAfterMs?: number | undefined };
/** Asks the app to run one tool. The app (the host) checks every switch, the schema again and the limits; this process only forwards. */
export type BridgeCall = (tool: string, args: Record<string, unknown>) => Promise<{ ok: true; data: unknown } | BridgeRefusal>;

type Content = { content: Array<{ type: 'text'; text: string }>; structuredContent?: Record<string, unknown>; isError?: boolean };
const asObject = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : { value: v });

/**
 * Ticket 831 / IDX-932: the stdio server. Registers exactly the catalogue (`CONTROL_TOOLS`): one name, title, help, strict input schema and
 * hints per tool, so a client sees what each tool may do before calling it. An answer comes back twice: as `structuredContent` and as JSON
 * text (for clients that read only text). A refusal is `isError` with `{ error: { code, message } }`.
 * A tool another feature registers itself goes below the loop (see CLI_BRIDGE.tools).
 */
/** A tool the app adds beside the control catalogue (Toolbox). `args: skill` takes `{ name }`; `any` takes the upstream arguments. */
export interface BridgeExtra { name: string; title: string; description: string; readOnly: boolean; args: 'skill' | 'any' }

const skillArgs = z.object({ name: z.string().min(1).max(80) }).strict();
const anyArgs = z.looseObject({});

export function createBridgeServer(call: BridgeCall, version: string, extra: readonly BridgeExtra[] = [], opts?: { control?: boolean | undefined }): McpServer {
  const server = new McpServer({ name: CLI_BRIDGE.serverName, version, title: PRODUCT_NAME });
  const run = async (tool: string, args: Record<string, unknown>): Promise<Content> => {
    try {
      const r = await call(tool, args);
      if (r.ok) {
        const data = asObject(r.data);
        return { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], structuredContent: data };
      }
      const error = { code: r.code ?? 'failed', message: r.error, ...(r.retryAfterMs !== undefined ? { retryAfterMs: r.retryAfterMs } : {}) };
      return { isError: true, content: [{ type: 'text', text: r.error }], structuredContent: { error } };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      return { isError: true, content: [{ type: 'text', text: message }], structuredContent: { error: { code: 'not_running', message } } };
    }
  };
  if (opts?.control !== false) for (const t of CONTROL_TOOLS) registerControlTool(server, t, run);
  for (const t of extra) {
    server.registerTool(t.name, {
      title: t.title,
      description: t.description,
      inputSchema: t.args === 'skill' ? skillArgs : anyArgs,
      annotations: { title: t.title, readOnlyHint: t.readOnly, destructiveHint: false, idempotentHint: t.readOnly, openWorldHint: false },
    }, async (args: Record<string, unknown>) => run(t.name, args));
  }
  return server;
}

/** One catalogue row → one MCP tool. Hints follow the row's effect; nothing reaches beyond this Mac (`openWorldHint: false`). */
export function registerControlTool(server: McpServer, t: ControlTool, run: (tool: string, args: Record<string, unknown>) => Promise<Content>): void {
  server.registerTool(t.name, {
    title: t.title,
    description: t.help,
    inputSchema: t.input,
    annotations: {
      title: t.title,
      readOnlyHint: t.effect === 'read',
      destructiveHint: t.effect === 'dangerous',
      idempotentHint: t.idempotent,
      openWorldHint: false,
    },
  }, (args: Record<string, unknown>) => run(t.name, args));
}
