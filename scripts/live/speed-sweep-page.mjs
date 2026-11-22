// IDX-1349: the page-side probes of the speed sweep (speed-sweep-check.mjs), as source strings evaluated in the renderer over CDP.

/**
 * `__ss`: click (or key) to first correct paint. `arm(cond)` waits for the next pointerdown/keydown (a capture listener, before the app's
 * own handler) and then checks `cond()` once per animation frame; the first frame where it holds is the paint that shows the result, and
 * the time is taken in the task right after that frame (a MessageChannel message), so it includes that frame's style, layout and paint.
 * `wait()` resolves with the milliseconds, or -1 when `cond` never held within the cap.
 * `type()` records key press to paint for the message box (keydown to the task after the frame that follows its `input` event).
 * `frames()` records frame gaps and long tasks until `stopFrames()`.
 */
export const PROBES = String.raw`(() => {
  if (window.__ss) return true;
  const after = (fn) => { const ch = new MessageChannel(); ch.port1.onmessage = () => fn(performance.now()); ch.port2.postMessage(0); };
  const S = window.__ss = {
    arm(cond, capMs = 8000) {
      S.t0 = 0; const born = performance.now();
      const onIn = (e) => { if (!S.t0) S.t0 = e.timeStamp; };
      addEventListener('pointerdown', onIn, true); addEventListener('keydown', onIn, true);
      S.p = new Promise((res) => {
        const done = (v) => { removeEventListener('pointerdown', onIn, true); removeEventListener('keydown', onIn, true); res(v); };
        const tick = () => {
          let ok = false; if (S.t0) { try { ok = !!cond(); } catch { ok = false; } }
          if (ok) return after((t) => done(+(t - S.t0).toFixed(1)));
          if (performance.now() - born > capMs) return done(-1);
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
      return true;
    },
    wait() { return S.p; },
    typeArm() {
      S.lat = []; let k = 0;
      S.kd = (e) => { if (e.key.length === 1) k = e.timeStamp; };
      S.in = () => { if (!k) return; const t0 = k; k = 0; requestAnimationFrame(() => after((t) => S.lat.push(t - t0))); };
      addEventListener('keydown', S.kd, true); addEventListener('input', S.in, true);
      return true;
    },
    typeRead() { removeEventListener('keydown', S.kd, true); removeEventListener('input', S.in, true); return S.lat.slice(); },
    frames() {
      const r = S.rec = { gaps: [], long: [], last: performance.now(), stop: false };
      try { r.po = new PerformanceObserver((l) => { for (const e of l.getEntries()) r.long.push(e.duration); }); r.po.observe({ type: 'longtask', buffered: false }); } catch { /* no longtask */ }
      const step = (t) => { r.gaps.push(t - r.last); r.last = t; if (!r.stop) requestAnimationFrame(step); };
      requestAnimationFrame(step);
      return true;
    },
    stopFrames() { const r = S.rec; r.stop = true; try { r.po?.disconnect(); } catch { /* gone */ } return { gaps: r.gaps.slice(2), long: r.long }; },
  };
  return true;
})()`;

/**
 * React commit census, installed before React loads (Page.addScriptToEvaluateOnNewDocument): a minimal devtools hook. For every commit it
 * walks only the fibers React worked on (a subtree whose child pointer did not change was skipped by React and is skipped here) and
 * counts the components that rendered, and of those the ones whose props were shallow-equal to the last render (re-rendered for
 * nothing visible to them: a parent, a context or a store selector woke them). Names need an unminified build to be readable.
 */
export const REACT_HOOK = String.raw`(() => {
  const C = window.__rc = { on: false, commits: 0, rendered: {}, same: {}, mounted: 0, total: 0 };
  const COMP = new Set([0, 1, 11, 14, 15]);
  const nameOf = (f) => { let t = f.type; if (!t || typeof t === 'string') return null; if (f.tag === 14 || f.tag === 15) t = t.type ?? t; if (t.render) t = t.render; return t.displayName || t.name || 'anon'; };
  const shallow = (a, b) => { if (a === b) return true; if (!a || !b) return false; const ka = Object.keys(a); if (ka.length !== Object.keys(b).length) return false; for (const k of ka) if (!Object.is(a[k], b[k])) return false; return true; };
  const walk = (f) => {
    const prev = f.alternate;
    if (COMP.has(f.tag)) {
      if (!prev) C.mounted++;
      else if (f.flags & 1) { const n = nameOf(f); C.total++; C.rendered[n] = (C.rendered[n] ?? 0) + 1; if (shallow(f.memoizedProps, prev.memoizedProps)) C.same[n] = (C.same[n] ?? 0) + 1; }
    }
    if (prev && f.child === prev.child) return;
    for (let c = f.child; c; c = c.sibling) walk(c);
  };
  let id = 0;
  window.__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true, renderers: new Map(), isDisabled: false,
    inject(r) { id += 1; this.renderers.set(id, r); return id; },
    checkDCE() {}, onScheduleFiberRoot() {}, onPostCommitFiberRoot() {}, onCommitFiberUnmount() {}, setStrictMode() {},
    onCommitFiberRoot(_id, root) { if (!C.on) return; C.commits++; try { walk(root.current); } catch { /* a shape we do not know */ } },
  };
  C.reset = () => { C.commits = 0; C.rendered = {}; C.same = {}; C.mounted = 0; C.total = 0; };
  C.read = () => {
    const top = (o) => Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([n, k]) => n + ' ' + k);
    return { commits: C.commits, rendered: C.total, mounted: C.mounted, unchangedProps: Object.values(C.same).reduce((a, b) => a + b, 0), widest: top(C.rendered), wasted: top(C.same) };
  };
})()`;

/** Median, spread and count of a list of numbers (ms). */
export function stat(xs) {
  const v = xs.filter((x) => Number.isFinite(x) && x >= 0).sort((a, b) => a - b);
  if (v.length === 0) return { n: 0, median: null, min: null, max: null, p95: null, misses: xs.length };
  const q = (p) => +v[Math.min(v.length - 1, Math.floor(v.length * p))].toFixed(1);
  return { n: v.length, median: q(0.5), min: +v[0].toFixed(1), max: +v.at(-1).toFixed(1), p95: q(0.95), misses: xs.length - v.length };
}

/** Frame gaps -> the numbers the table shows. */
export function frameStat({ gaps, long }) {
  const s = stat(gaps);
  return { frames: gaps.length, median: s.median, p95: s.p95, max: s.max, over33: gaps.filter((g) => g > 33.4).length, over50: gaps.filter((g) => g > 50).length, longTasks: long.length, longestTask: long.length ? +Math.max(...long).toFixed(1) : 0 };
}
