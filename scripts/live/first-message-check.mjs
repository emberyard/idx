#!/usr/bin/env node
// IDX-1182 (polish, POLISH-SPEC "States and motion (round 1b)"): the first message of a new chat moves the message box ONCE.
//   node scripts/live/first-message-check.mjs [outDir] [--size=2560x1440] [--theme=dark|light] [--only=home,project,...]
// Scratch IDX Dev, fake claude CLI, hidden window, CDP only; needs `pnpm build`. Never touches an installed IDX or its data.
// An in-page recorder logs every animation frame for ~1.2 s after Enter: the message box rect, the transcript scroller rect and
// scrollTop, the column's placement (center / dock) at every React commit (MutationObserver, so a state that never paints is still
// seen), and every Element.animate call on the message box. For each case it asserts:
//   - the placement goes center -> dock once and never back (no second docking),
//   - the box is animated at most once, it moves over at least 3 frames, no single frame carries more than 30% of the travel
//     (a move is a run of moving frames; three still frames end it, so a later move is a second docking),
//   - nothing moves the box after that one transition has ended, it ends docked at the bottom,
//   - focus stays in the box, and under reduced motion it simply appears docked (no transform animation).
// With an outDir it also writes <case>-frames.json (rAF log, commits, animate calls, screencast frame times) and the screencast jpgs.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { boot, log, sleep } from './states-boot.mjs';
import { mk } from './states-kit.mjs';

const args = process.argv.slice(2);
const OUT = args.find((a) => !a.startsWith('--')) ?? null;
const opt = (k, d) => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const [SW, SH] = opt('size', '2560x1440').split('x').map(Number);
const THEME = opt('theme', 'dark');
const ONLY = opt('only', null)?.split(',');
if (OUT) mkdirSync(OUT, { recursive: true });

const ctx = await boot({ streamMs: 4000, toolMs: 30000, startLive: false, size: [SW, SH, 2] });
const M = ctx.M; const I = mk(M);
const fails = [];
const check = (ok, what) => { log(ok ? 'ok  ' : 'FAIL', what); if (!ok) fails.push(what); };

await M.eval(`(() => {
  const r2 = (n) => Math.round(n * 100) / 100;
  const rect = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return [r2(b.x), r2(b.y), r2(b.width), r2(b.height)]; };
  const box = () => document.querySelector('[data-testid=composer-slot]');
  const placement = () => document.querySelector('[data-placement]')?.getAttribute('data-placement') ?? null;
  const store = () => { try { const s = window.__idxTest.getState(); const out = Object.fromEntries(Object.entries(s.outgoing ?? {}).filter(([, l]) => l.length).map(([k, l]) => [k.slice(-6) || "''", l.length]));
    return { project: s.activeProjectId?.slice(-6) ?? null, session: (s.activeProjectId ? s.activeSessionByProject[s.activeProjectId] : null)?.slice(-6) ?? null, outgoing: out }; } catch { return null; } };
  const real = Element.prototype.animate;
  window.__fm = { on: false,
    start() { this.on = true; this.t0 = performance.now(); this.epoch0 = performance.timeOrigin + this.t0; this.frames = []; this.commits = []; this.anims = []; this.shifts = [];
      const now = () => r2(performance.now() - this.t0);
      let lastP = placement(); let lastS = JSON.stringify(store());
      this.mo = new MutationObserver(() => { const p = placement(); const s = JSON.stringify(store()); const hero = document.querySelector('[data-transcript-scroller]')?.firstElementChild;
        const what = hero ? (hero.getAttribute('aria-label') || hero.getAttribute('data-testid') || hero.tagName.toLowerCase()) : null;
        if (p !== lastP || s !== lastS) { this.commits.push({ t: now(), placement: p, box: rect(box()), scroller: what, store: store() }); lastP = p; lastS = s; } });
      this.mo.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-placement'] });
      const self = this;
      Element.prototype.animate = function (kf, o) { if (self.on && this === box()) self.anims.push({ t: now(), keyframes: JSON.stringify(kf), duration: typeof o === 'object' ? o.duration : o, from: rect(this) }); return real.call(this, kf, o); };
      try { this.po = new PerformanceObserver((l) => { for (const e of l.getEntries()) this.shifts.push({ t: r2(e.startTime - this.t0), value: r2(e.value * 1000) / 1000, sources: (e.sources ?? []).map((s) => (s.node?.getAttribute?.('data-testid') || s.node?.nodeName || '?')) }); }); this.po.observe({ type: 'layout-shift' }); } catch {}
      const tick = () => { if (!this.on) return; const sc = document.querySelector('[data-transcript-scroller]');
        this.frames.push({ t: now(), box: rect(box()), scroller: rect(sc), scrollTop: sc ? r2(sc.scrollTop) : null, scrollHeight: sc?.scrollHeight ?? null, placement: placement(),
          intro: !!document.querySelector('[data-new-chat-intro]'), log: document.querySelectorAll('[data-transcript-scroller] [role=log]').length,
          focus: document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.tagName ?? null });
        requestAnimationFrame(tick); };
      requestAnimationFrame(tick); return this.epoch0; },
    mark() { return performance.now() - this.t0; },
    stop() { this.on = false; this.mo?.disconnect(); this.po?.disconnect(); Element.prototype.animate = real; return { frames: this.frames, commits: this.commits, anims: this.anims, shifts: this.shifts }; } };
  return 1; })()`);

let shots = []; let casting = false;
M.ws.addEventListener('message', (m) => { const d = JSON.parse(m.data); if (d.method === 'Page.screencastFrame') { if (casting) shots.push({ ts: d.params.metadata.timestamp * 1000, data: d.params.data }); M.ws.send(JSON.stringify({ id: 900000 + Math.floor(Math.random() * 1e9), method: 'Page.screencastFrameAck', params: { sessionId: d.params.sessionId } })); } });

const typeBox = async (text) => { await M.eval(`document.querySelector('textarea[aria-label=Message]').focus()`); await I.type(text); await sleep(200); };

function analyse(rec, mark) {
  const after = rec.frames.filter((f) => f.t >= mark - 1);
  const before = rec.frames.filter((f) => f.t < mark - 1 && f.box).at(-1);
  const ys = (before ? [before, ...after] : after).filter((f) => f.box).map((f) => ({ t: f.t, y: f.box[1] }));
  // `still` = frames without movement before this one: a long frame under load is not a pause, three still frames are
  let still = 0;
  const steps = ys.slice(1).map((s, i) => ({ t: s.t, dy: s.y - ys[i].y })).flatMap((s) => { if (Math.abs(s.dy) <= 0.25) { still++; return []; } const r = { ...s, still }; still = 0; return [r]; });
  const travel = ys.length ? ys.at(-1).y - ys[0].y : 0;
  // a "move" is a run of moving frames; a gap of more than 3 still frames splits two moves
  const moves = []; for (const s of steps) { const m = moves.at(-1); if (m && s.still < 3) { m.end = s.t; m.frames++; m.px += s.dy; m.max = Math.max(m.max, Math.abs(s.dy)); m.dirs.add(Math.sign(s.dy)); } else moves.push({ start: s.t, end: s.t, frames: 1, px: s.dy, max: Math.abs(s.dy), dirs: new Set([Math.sign(s.dy)]) }); }
  const sc = after.filter((f) => f.scroller).map((f) => ({ t: f.t, y: f.scroller[1], h: f.scroller[3], top: f.scrollTop }));
  const scSteps = sc.slice(1).map((s, i) => ({ t: s.t, d: Math.max(Math.abs(s.y - sc[i].y), Math.abs(s.top - sc[i].top)) }));
  const placements = rec.commits.filter((c) => c.t >= mark - 1).map((c) => c.placement).filter((p, i, a) => p !== a[i - 1]);
  return {
    travel: +travel.toFixed(1), maxStep: steps.length ? Math.max(...steps.map((s) => Math.abs(s.dy))) : 0, movingFrames: steps.length,
    moves: moves.map((m) => ({ startMs: +(m.start - mark).toFixed(1), endMs: +(m.end - mark).toFixed(1), frames: m.frames, px: +m.px.toFixed(1), maxFramePx: +m.max.toFixed(1), reversed: m.dirs.size > 1 })),
    boxAnimations: rec.anims.filter((a) => a.t >= mark - 1).map((a) => ({ atMs: +(a.t - mark).toFixed(1), keyframes: a.keyframes, duration: a.duration })),
    placements, transcriptMaxFramePx: scSteps.length ? +Math.max(...scSteps.map((s) => s.d)).toFixed(1) : 0,
    endBox: ys.at(-1)?.y ?? null, startBox: ys[0]?.y ?? null,
    focusEnd: after.at(-1)?.focus ?? null,
    layoutShifts: rec.shifts.filter((s) => s.t >= mark - 1).length,
  };
}

async function record(name, { setup, act, reduced = false, waitMs = 1300 }) {
  if (ONLY && !ONLY.some((o) => name.startsWith(o))) return null;
  await M.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: THEME }, { name: 'prefers-reduced-motion', value: reduced ? 'reduce' : 'no-preference' }] });
  await setup(); await sleep(700);
  const epoch0 = await M.eval('__fm.start()'); await sleep(100);
  if (OUT) { shots = []; casting = true; await M.send('Page.startScreencast', { format: 'jpeg', quality: 72, maxWidth: 1280, maxHeight: 720, everyNthFrame: 1 }); await sleep(200); }
  const reducedNow = await M.eval(`matchMedia('(prefers-reduced-motion: reduce)').matches`);
  if (reducedNow !== reduced) throw new Error(`${name}: prefers-reduced-motion is ${reducedNow}, expected ${reduced}`);
  const mark = await M.eval('__fm.mark()'); await act(); await sleep(waitMs);
  if (OUT) { casting = false; try { await M.send('Page.stopScreencast'); } catch {} }
  const rec = await M.eval('__fm.stop()');
  const a = analyse(rec, mark);
  log(name, JSON.stringify({ ...a, boxAnimations: a.boxAnimations.length }));
  if (OUT) {
    const dir = join(OUT, `_raw-${name}`); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
    const cast = shots.map((s, i) => { const file = `${String(i).padStart(3, '0')}.jpg`; writeFileSync(join(dir, file), Buffer.from(s.data, 'base64')); return { file, t: +(s.ts - epoch0).toFixed(1) }; });
    writeFileSync(join(OUT, `${name}-frames.json`), JSON.stringify({ case: name, size: [SW, SH], theme: THEME, markMs: mark, analysis: a, ...rec, screencast: cast, dir }, null, 0));
  }
  return a;
}

function assertOnce(name, a, { reduced = false } = {}) {
  check(a.placements.join('>') === 'dock' || a.placements.join('>') === 'center>dock', `${name}: placement docks once and stays (${a.placements.join(' > ') || 'no change'})`);
  check(a.endBox !== null && a.endBox > a.startBox, `${name}: the box ends lower than it started (${a.startBox} -> ${a.endBox})`);
  check(a.focusEnd === 'Message', `${name}: focus stays in the message box (${a.focusEnd})`);
  if (reduced) {
    check(a.boxAnimations.length === 0, `${name}: no slide under reduced motion (${a.boxAnimations.length} animate calls)`);
    check(a.moves.length <= 1 && (a.moves[0]?.frames ?? 1) === 1, `${name}: under reduced motion the box simply appears docked (${a.moves.length} moves)`);
    return;
  }
  check(a.boxAnimations.length === 1, `${name}: the box is animated exactly once (${a.boxAnimations.length}: ${a.boxAnimations.map((x) => x.atMs + 'ms').join(', ')})`);
  check(a.moves.length === 1 && !a.moves[0].reversed, `${name}: one continuous move, no second docking (${a.moves.map((m) => `${m.startMs}..${m.endMs}ms ${m.px}px`).join(' | ')})`);
  check(a.maxStep <= Math.max(24, Math.abs(a.travel) * 0.3), `${name}: no single frame carries more than 30% of the travel (${a.maxStep.toFixed(1)} of ${Math.abs(a.travel).toFixed(0)} px)`);
  check(a.movingFrames >= 3, `${name}: the move spans at least 3 frames (${a.movingFrames})`);
}

const homeSetup = async () => { await ctx.act('a.closeSettings()'); await ctx.act('a.openHome()'); await sleep(300); await ctx.act('await a.newChat()'); await sleep(700); await typeBox('Say hello'); };
const projectSetup = async () => { await ctx.act('a.closeSettings()'); await ctx.act(`await a.newChatInProject(${JSON.stringify(ctx.pid)})`); await sleep(700); await typeBox('Say hello'); };
const summary = {};
try {
  await ctx.theme(THEME); await I.move(3, 3);
  for (const [name, setup] of [['home', homeSetup], ['project', projectSetup]]) {
    const a = await record(name, { setup, act: () => I.key('Enter') });
    if (a) { summary[name] = a; assertOnce(name, a); }
  }
  for (const [name, setup] of [['home', homeSetup], ['project', projectSetup]]) {
    const r = await record(`${name}-reduced`, { setup, act: () => I.key('Enter'), reduced: true });
    if (r) { summary[`${name}-reduced`] = r; assertOnce(`${name}-reduced`, r, { reduced: true }); }
  }
  // two fast sends in a row from a new chat: both arrive, the box still docks once
  if (!ONLY || ONLY.includes('twice')) {
    await M.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: THEME }, { name: 'prefers-reduced-motion', value: 'no-preference' }] });
    await projectSetup();
    await I.key('Enter'); await typeBox('And again'); await I.key('Enter');
    let texts = [];
    for (let i = 0; i < 40; i++) { await sleep(250); texts = await M.eval(`(() => { const s = window.__idxTest.getState(); const sid = s.activeSessionByProject[s.activeProjectId]; return (s.messages[sid] ?? []).filter((m) => m.role === 'user').map((m) => (m.parts ?? []).map((p) => p.text ?? '').join(' ').trim()); })()`); if (texts.some((t) => /Say hello/.test(t)) && texts.some((t) => /And again/.test(t))) break; }
    if (process.env.FM_DEBUG) log('twice state', JSON.stringify(await M.eval(`(() => { const s = window.__idxTest.getState(); const sid = s.activeSessionByProject[s.activeProjectId]; return { box: document.querySelector('textarea[aria-label=Message]')?.value, outgoing: s.outgoing, msgs: (s.messages[sid] ?? []).map((m) => [m.role, m.queued, JSON.stringify(m.parts).slice(0, 80)]), status: s.sessions[sid]?.status }; })()`)));
    check(texts.some((t) => /Say hello/.test(t)) && texts.some((t) => /And again/.test(t)), `twice: both fast messages are in the chat (${JSON.stringify(texts)})`);
    summary.twice = texts;
  }
} catch (e) { console.error(e); fails.push(String(e.message ?? e)); } finally { await ctx.close(); }
if (OUT) writeFileSync(join(OUT, `summary-${SW}x${SH}-${THEME}.json`), JSON.stringify({ size: [SW, SH], theme: THEME, summary, fails }, null, 1));
if (fails.length) { console.error(`first-message-check: ${fails.length} failure(s)`); process.exit(1); }
console.log('first-message-check: all ok');
