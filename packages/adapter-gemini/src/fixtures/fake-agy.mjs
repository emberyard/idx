#!/usr/bin/env node
// A stand-in for Antigravity CLI `agy` 1.3.3 that replays agy-1.3.3-stream.json (IDX-70 tests + the live CDP run).
// Put a symlink named `agy` to this file first on PATH. It never contacts Google.
//   FAKE_AGY_SIGNED_OUT=1  behave like a signed-out agy (the real 2026-10-13 capture)
//   FAKE_AGY_LOG=<file>    append one JSON line per invocation ({pid, args, cwd})
// Turn choice is keyed on the prompt: "WRITE" → the write turn, "TEST" → the denied shell turn (or the approved one
// under --dangerously-skip-permissions), the retry text → the approved one, anything else → the text reply.
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
// idx-fake-lifeline v1 (ticket 1377; canonical text: scripts/live/fake-lifeline.mjs, kept identical by packages/protocol/test/fake-lifeline.test.ts).
// This fake ends itself when its parent goes away or after IDX_FAKE_MAX_LIFE_MS (default 30 min); IDX_KEEPALIVE is the `node -e` source for a child that does the same.
const IDX_KEEPALIVE = "/*idx-fake-keepalive*/const idxP=process.ppid;setInterval(()=>{if(process.ppid!==idxP||(process.ppid===1&&process.platform==='darwin'))process.exit(0)},2000);setTimeout(()=>process.exit(0),Number(process.env.IDX_FAKE_MAX_LIFE_MS)||1800000)";
{ const p = process.ppid; setInterval(() => { if (process.ppid !== p || (process.ppid === 1 && process.platform === 'darwin')) process.exit(0); }, 2000).unref(); setTimeout(() => process.exit(0), Number(process.env.IDX_FAKE_MAX_LIFE_MS) || 1800000).unref(); }

const here = dirname(fileURLToPath(import.meta.url))
const fx = JSON.parse(readFileSync(`${here}/agy-1.3.3-stream.json`, 'utf8'))
const args = process.argv.slice(2)
const signedOut = process.env.FAKE_AGY_SIGNED_OUT === '1'
if (process.env.FAKE_AGY_LOG) appendFileSync(process.env.FAKE_AGY_LOG, `${JSON.stringify({ pid: process.pid, args, cwd: process.cwd(), ts: Date.now() })}\n`)
const cwd = process.cwd()
const sub = (v) => JSON.parse(JSON.stringify(v).replaceAll('__CWD__', cwd))
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

if (args.includes('--version')) { console.log('1.3.3'); process.exit(0) }
if (args.includes('--help')) { console.log('Usage of agy (fake for IDX tests)'); process.exit(0) }
const refuseModels = () => { console.error('fake agy: models takes no arguments'); process.exit(2) }
if (args[0] === 'models') {
  if (args.length !== 1) refuseModels()
  if (signedOut) { console.error('Error: Please sign in to view available models. Launch the CLI without arguments to sign in.'); process.exit(1) }
  out(fx.models); process.exit(0)
}
// Wrong shapes are refused, as the real CLI refuses them (IDX-560): an unknown flag, a flag without its value, or a
// stream-json run that does not set both formats exits 2 and never replays a turn.
const refuse = (why) => { console.error(`fake agy: ${why}`); process.exit(2) }
const VALUE_FLAGS = new Set(['--output-format', '--input-format', '--conversation', '--mode', '--model'])
const BOOL_FLAGS = new Set(['--disable-slash-commands', '--dangerously-skip-permissions'])
if (args[0] !== 'models' && args.length > 0) {
  for (let i = 0; i < args.length; i++) {
    const a = args[i]
    if (VALUE_FLAGS.has(a)) { const v = args[++i]; if (v === undefined || v.startsWith('--')) refuse(`${a} needs a value`) }
    else if (!BOOL_FLAGS.has(a)) refuse(`unknown argument ${a}`)
  }
  const flag = (n) => args[args.indexOf(n) + 1]
  if (args.includes('--output-format') && (flag('--output-format') !== 'stream-json' || flag('--input-format') !== 'stream-json')) refuse('stream mode needs --output-format stream-json --input-format stream-json')
  if (args.includes('--mode') && !['ask', 'accept-edits', 'auto', 'plan'].includes(flag('--mode'))) refuse(`unknown mode ${flag('--mode')}`)
}
if (!args.includes('--output-format')) {
  // Interactive `agy` (Home ▸ Sign in runs this in the terminal): a stand-in screen, never a real sign-in.
  console.log('fake agy: this is where Google\'s sign-in screen would be. Press Ctrl+C.')
  setInterval(() => undefined, 1 << 30)
} else {
  const skip = args.includes('--dangerously-skip-permissions')
  const rl = createInterface({ input: process.stdin })
  if (signedOut) {
    for (const l of fx.signedOut.stderr) console.error(l)
    rl.once('line', () => { for (const o of fx.signedOut.stdout) out(o); process.exit(1) })
  } else {
    out(sub(fx.init))
    let chain = Promise.resolve()
    rl.on('line', (line) => {
      chain = chain.then(async () => {
        let text = ''
        try {
          const m = JSON.parse(line)
          if (m.event !== 'user' || typeof m.message?.content !== 'string') throw new Error('shape')
          text = m.message.content
        } catch { out({ event: 'result', result: { status: 'ERROR', error: 'invalid input line (want {"event":"user","message":{"content":string}})' } }); process.exit(1) }
        const t = /you may now run/i.test(text) ? 3 : /TEST/.test(text) ? (skip ? 3 : 2) : /WRITE/.test(text) ? 1 : 0
        for (const ev of sub(fx.turns[t])) {
          await sleep(40)
          if (ev._write) { mkdirSync(dirname(ev._write.path), { recursive: true }); writeFileSync(ev._write.path, ev._write.content); continue }
          if (ev._stderr) { console.error(ev._stderr); continue }
          out(ev)
        }
      })
    })
    rl.on('close', () => { void chain.then(() => process.exit(0)) })
  }
}
