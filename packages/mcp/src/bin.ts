#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ENV_CONTROL_CALLER, ENV_CONTROL_TOKEN } from '@idx/protocol/config-control';
import { dataRoot, hostBridge, hostCall, readHost } from './host-client.js';
import { createBridgeServer } from './server.js';

const root = dataRoot(process.argv.slice(2), process.env, process.platform);
let version = 'unknown';
try { version = readHost(root).version; } catch { /* the app may start later; each call looks again */ }
const caller = process.env[ENV_CONTROL_CALLER]?.slice(0, 64) || undefined;
// IDX-1271: the app's proof that this server runs for that chat (set by the app when it started the agent).
const token = process.env[ENV_CONTROL_TOKEN]?.slice(0, 64) || undefined;
const bridge = await hostBridge(root, caller, token);
await createBridgeServer(hostCall(root, caller, token), version, bridge.tools, { control: bridge.control }).connect(new StdioServerTransport());
