#!/usr/bin/env node
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { dataRoot, hostCall, readHost } from './host-client.js';
import { createBridgeServer } from './server.js';

const root = dataRoot(process.argv.slice(2), process.env);
let version = 'unknown';
try { version = readHost(root).version; } catch { /* the app may start later; each call looks again */ }
await createBridgeServer(hostCall(root), version).connect(new StdioServerTransport());
