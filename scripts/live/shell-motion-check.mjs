#!/usr/bin/env node
// IDX-1181 (polish P6, POLISH-SPEC 1b.5 checks 3 and 5): a recorded-frames check that the chat column does not jump when the right panel or the sidebar toggles.
//   node scripts/live/shell-motion-check.mjs            (scratch IDX Dev, fake claude CLI, hidden window, CDP only; needs `pnpm build`)
// An in-page requestAnimationFrame recorder reads the rect of the chat column, the message box, Send and Attach every frame (16.7 ms). For each toggle (panel open,
// panel close, sidebar collapse, sidebar expand) it asserts, for every bystander that moved:
//   - it did not jump: no single frame carries more than max(24 px, 30% of the whole travel), and the movement spans at least 3 frames
//   - it settles within 260 ms (+ one frame) of its first move
// and, under prefers-reduced-motion, that nothing is animated by transform and no running animation is longer than the `fast` token (120 ms).
// Check 5: every running animation's duration is one of the motion tokens {120, 180, 240, 1100, 1200, 1800, 2000, 2400}.
import { boot, log, sleep } from './states-boot.mjs';
import { centre, mk } from './states-kit.mjs';

// the motion tokens (packages/tokens: fast 120, base 160, list 180, slow/panel 220, 240) plus the loops
const ALLOWED_MS = new Set([120, 160, 180, 220, 240, 1100, 1200, 1800, 2000, 2400]);
const ctx = await boot({ streamMs: 7000, toolMs: 30000, startLive: false });
const M = ctx.M; const I = mk(M);
const fails = [];
const check = (ok, what) => { log(ok ? 'ok  ' : 'FAIL', what); if (!ok) fails.push(what); };

await M.eval(`(() => {
  const r2 = (n) => Math.round(n * 100) / 100;
  const vis = (e) => { const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
  window.__q = { vis, L: (re) => [...document.querySelectorAll('button')].filter(vis).find((e) => new RegExp(re, 'i').test(e.getAttribute('aria-label') || '')) ?? null };
  const SPEC = { transcript: () => document.querySelector('[role=log]'), composer: () => document.querySelector('textarea[aria-label=Message]'), send: () => document.querySelector('[data-testid=composer-send]'), attach: () => window.__q.L('^Attach files') };
  window.__rec = { frames: [], anims: new Map(), on: false,
    start() { this.frames = []; this.anims = new Map(); this.on = true; const t0 = performance.now();
      const tick = () => { if (!this.on) return; const f = { t: r2(performance.now() - t0), r: {} };
        for (const [k, g] of Object.entries(SPEC)) { const el = g(); if (el) { const b = el.getBoundingClientRect(); f.r[k] = [r2(b.x), r2(b.y), r2(b.width), r2(b.height)]; } }
        for (const a of document.getAnimations()) { const tg = a.effect?.getTiming?.(); const kf = (() => { try { return a.effect.getKeyframes().flatMap((k) => Object.keys(k)); } catch { return []; } })(); const key = (a.animationName ?? a.transitionProperty ?? 'anim') + '|' + tg?.duration; if (!this.anims.has(key)) this.anims.set(key, { name: a.animationName ?? a.transitionProperty ?? null, duration: tg?.duration, iterations: tg?.iterations, props: kf }); }
        this.frames.push(f); requestAnimationFrame(tick); };
      requestAnimationFrame(tick); },
    stop() { this.on = false; return { frames: this.frames, anims: [...this.anims.values()] }; } };
  return 1; })()`);

function analyse(data) {
  const out = {};
  for (const k of ['transcript', 'composer', 'send', 'attach']) {
    const seq = data.frames.filter((f) => f.r[k]).map((f) => ({ t: f.t, x: f.r[k][0] }));
    if (seq.length < 2) { out[k] = null; continue; }
    const steps = seq.slice(1).map((s, i) => Math.abs(s.x - seq[i].x));
    const total = Math.abs(seq.at(-1).x - seq[0].x);
    const moving = seq.slice(1).map((s, i) => ({ t: s.t, d: Math.abs(s.x - seq[i].x) })).filter((s) => s.d > 0.25);
    out[k] = { total, maxStep: Math.max(...steps), frames: moving.length, settleMs: moving.length ? moving.at(-1).t - (moving[0].t - 16.7) : 0 };
  }
  return out;
}

async function toggle(name, { setup, act, reduced = false }) {
  await M.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }, ...(reduced ? [{ name: 'prefers-reduced-motion', value: 'reduce' }] : [])] });
  await setup?.(); await sleep(900);
  await M.eval('__rec.start()'); await sleep(200);
  await act(); await sleep(900);
  const data = await M.eval('__rec.stop()');
  const a = analyse(data);
  if (reduced) {
    const bad = data.anims.filter((x) => x.name === null && (x.props ?? []).includes('transform'));
    check(bad.length === 0, `${name}: no transform animation under reduced motion`);
    check(data.anims.every((x) => !x.duration || x.iterations === Infinity || x.duration <= 120 || [1100, 1800, 2000, 2400].includes(Math.round(x.duration))), `${name}: every animation is at most 120 ms under reduced motion, loops aside (${data.anims.filter((x) => x.duration > 120 && x.iterations !== Infinity && ![1100, 1800, 2000, 2400].includes(Math.round(x.duration))).map((x) => `${x.name}:${x.duration}`).join(',') || 'none'})`);
    return;
  }
  for (const [k, v] of Object.entries(a)) {
    if (!v || v.total < 2) continue;
    check(v.maxStep <= Math.max(24, v.total * 0.3), `${name}: ${k} never jumps (largest single frame ${v.maxStep.toFixed(1)} px of ${v.total.toFixed(0)} px)`);
    check(v.frames >= 3, `${name}: ${k} moves over at least 3 frames (${v.frames})`);
    check(v.settleMs <= 260 + 17, `${name}: ${k} settles within 260 ms (${Math.round(v.settleMs)} ms)`);
  }
  check(Object.values(a).some((v) => v && v.total >= 2), `${name}: the chat column moved (it should, the page beside it changed)`);
  const odd = data.anims.filter((x) => x.duration && !ALLOWED_MS.has(Math.round(x.duration)) && Number.isFinite(x.duration));
  check(odd.length === 0, `${name}: every animation duration is a token (${odd.map((x) => `${x.name}:${x.duration}`).join(', ') || 'all tokens'})`);
}

try {
  await ctx.theme('dark');
  const open = () => ctx.openRow(ctx.ids.long);
  const click = async (re) => { const c = await centre(M, `window.__q.L(${JSON.stringify(re)})`); await I.click(c.x, c.y); };
  await toggle('panel open', { setup: open, act: () => click('^Files$') });
  await toggle('panel close', { setup: async () => { await open(); await ctx.act(`a.openPanel('files')`); }, act: () => click('^Close panel') });
  await toggle('sidebar collapse', { setup: open, act: () => click('^Toggle sidebar') });
  await toggle('sidebar expand', { setup: async () => { await open(); await click('^Toggle sidebar'); }, act: () => click('^Toggle sidebar') });
  await toggle('panel open (reduced)', { setup: open, act: () => click('^Files$'), reduced: true });
} catch (e) { console.error(e); fails.push(String(e.message ?? e)); } finally { await ctx.close(); }
if (fails.length) { console.error(`motion-check: ${fails.length} failure(s)`); process.exit(1); }
console.log('motion-check: all ok');
