#!/usr/bin/env node
/**
 * A tiny local tool server used to prove the Toolbox. One tool, ping, answers pong.
 * One JSON-RPC message per line, the same framing the tool-server library uses. Changes nothing and takes no keys.
 */

const tools = [{
  name: 'ping',
  description: 'Answers pong. Changes nothing.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
}];

let buf = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buf += chunk;
  let nl;
  while ((nl = buf.indexOf('\n')) >= 0) {
    const line = buf.slice(0, nl).replace(/\r$/, '');
    buf = buf.slice(nl + 1);
    if (line.trim() === '') continue;
    let msg;
    try { msg = JSON.parse(line); } catch { continue; }
    if (msg.id === undefined) continue;
    process.stdout.write(`${JSON.stringify(answer(msg))}\n`);
  }
});

function answer(msg) {
  if (msg.method === 'initialize') {
    return { jsonrpc: '2.0', id: msg.id, result: { protocolVersion: msg.params?.protocolVersion ?? '2024-11-05', capabilities: { tools: {} }, serverInfo: { name: 'fixture', version: '0' } } };
  }
  if (msg.method === 'tools/list') return { jsonrpc: '2.0', id: msg.id, result: { tools } };
  if (msg.method === 'tools/call') {
    if (msg.params?.name !== 'ping') return { jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'Unknown tool' }], isError: true } };
    return { jsonrpc: '2.0', id: msg.id, result: { content: [{ type: 'text', text: 'pong' }], isError: false } };
  }
  return { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'Method not found' } };
}
