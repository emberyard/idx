#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { ENV_CONTROL_CALLER } from '@idx/protocol/config-control';
import { dataRoot, hostCall, readHost } from './host-client.js';
import { createBridgeServer } from './server.js';

const root = dataRoot(process.argv.slice(2), process.env, process.platform);
let version = 'unknown';
try { version = readHost(root).version; } catch { /* the app may start later; each call looks again */ }
const caller = process.env[ENV_CONTROL_CALLER]?.slice(0, 64) || undefined;
await createBridgeServer(hostCall(root, caller), version).connect(new StdioServerTransport());
