#!/usr/bin/env node
// IDX-968: capture an ACP CLI's handshake with NO model call and NO sign-in: `initialize`, then `session/new` in an empty folder,
// then kill. Raw lines go to stdout as JSONL (`>` sent, `<` received) so they can be saved as a fixture next to the adapter.
// Usage: node scripts/live/acp-capture.mjs <binary> [acp-args...]      e.g.  node scripts/live/acp-capture.mjs kimi acp
// It never sends `authenticate` (that can open a browser login) and never sends a prompt. Run it in a throwaway folder.
import { spawn } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'

const [bin, ...args] = process.argv.slice(2)
if (!bin) { console.error('usage: acp-capture.mjs <binary> [args...]'); process.exit(2) }
const cwd = mkdtempSync(join(tmpdir(), 'idx-acp-capture-'))
const p = spawn(bin, args.length ? args : ['acp'], { cwd, stdio: ['pipe', 'pipe', 'pipe'] })
let id = 0
const send = (method, params) => { const f = { jsonrpc: '2.0', id: ++id, method, params }; console.log(`> ${JSON.stringify(f)}`); p.stdin.write(`${JSON.stringify(f)}\n`) }
createInterface({ input: p.stdout }).on('line', (l) => console.log(`< ${l.slice(0, 20000)}`))
p.stderr.on('data', (d) => console.error(String(d).slice(0, 1000)))
send('initialize', { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: 'idx', title: 'IDX', version: '0' } })
setTimeout(() => send('session/new', { cwd, mcpServers: [] }), 3000)
setTimeout(() => { p.kill('SIGTERM'); setTimeout(() => { p.kill('SIGKILL'); process.exit(0) }, 500) }, 9000)
