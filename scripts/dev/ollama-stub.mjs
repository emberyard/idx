#!/usr/bin/env node
/**
 * Tiny Anthropic Messages stand-in for a local model (IDX-1124).
 * GET /api/tags and /v1/models list names. POST /v1/messages streams SSE.
 * Query ?mode=text|tool|error|slow|bad-tool (default text).
 *   node scripts/dev/ollama-stub.mjs [port]
 */
import { createServer } from 'node:http';

const port = Number(process.argv[2] || process.env.PORT || 11434);
const models = { models: [{ name: 'qwen3-coder:latest' }, { name: 'stub:small' }] };

function sse(res, events) {
  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  let i = 0;
  const tick = () => {
    if (i >= events.length) { res.end(); return; }
    res.write(`event: ${events[i].event}\ndata: ${JSON.stringify(events[i].data)}\n\n`);
    i += 1;
    setTimeout(tick, events[i - 1].delay ?? 0);
  };
  tick();
}

const textEvents = (text) => ([
  { event: 'message_start', data: { type: 'message_start', message: { id: 'msg_stub', type: 'message', role: 'assistant', model: 'stub', content: [], stop_reason: null, usage: { input_tokens: 3, output_tokens: 0 } } } },
  { event: 'content_block_start', data: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } } },
  { event: 'content_block_delta', data: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } },
  { event: 'content_block_stop', data: { type: 'content_block_stop', index: 0 } },
  { event: 'message_delta', data: { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 4 } } },
  { event: 'message_stop', data: { type: 'message_stop' } },
]);

const toolEvents = [
  { event: 'message_start', data: { type: 'message_start', message: { id: 'msg_tool', type: 'message', role: 'assistant', model: 'stub', content: [], usage: { input_tokens: 3, output_tokens: 0 } } } },
  { event: 'content_block_start', data: { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_stub', name: 'Bash', input: {} } } },
  { event: 'content_block_delta', data: { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"command":"pwd"}' } } },
  { event: 'content_block_stop', data: { type: 'content_block_stop', index: 0 } },
  { event: 'message_delta', data: { type: 'message_delta', delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 8 } } },
  { event: 'message_stop', data: { type: 'message_stop' } },
];

const badTool = [
  { event: 'content_block_start', data: { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'toolu_bad', name: 'Bash', input: {} } } },
  { event: 'content_block_delta', data: { type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"command":' } } },
  { event: 'content_block_stop', data: { type: 'content_block_stop', index: 0 } },
  { event: 'message_stop', data: { type: 'message_stop' } },
];

const server = createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://localhost');
  if (req.method === 'GET' && (url.pathname === '/api/tags' || url.pathname === '/v1/models')) {
    const body = url.pathname === '/v1/models'
      ? JSON.stringify({ object: 'list', data: models.models.map((m) => ({ id: m.name })) })
      : JSON.stringify(models);
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(body);
    return;
  }
  if (req.method === 'POST' && url.pathname === '/v1/messages') {
    const mode = url.searchParams.get('mode') || 'text';
    if (mode === 'error') { res.writeHead(404, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { type: 'not_found', message: 'model "missing" not found, try pulling it first' } })); return; }
    const events = mode === 'tool' ? toolEvents : mode === 'bad-tool' ? badTool : textEvents(mode === 'slow' ? 'slow answer' : 'hello from the stub');
    if (mode === 'slow') events[2].delay = 400;
    sse(res, events);
    return;
  }
  res.writeHead(404);
  res.end('not found');
});

server.listen(port, '127.0.0.1', () => {
  process.stdout.write(`ollama-stub listening on ${port}\n`);
});
