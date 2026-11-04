/* Cloud check runs: renders remote-runs-data.json (built by `pnpm remote:report` from the run log) with the shared report kit. */
(function () {
  const D = JSON.parse(document.getElementById("data").textContent);
  const { esc, f, cf } = RK;
  const $ = (s) => document.querySelector(s);
  const T = D.totals, G = D.gate;
  const money = (v) => f.money(v, v < 1 ? 3 : 2);
  const sec = (v) => (v == null ? "–" : `${Math.round(v)}`);
  const day = (iso) => (iso ? new Date(iso).toLocaleString("en-GB", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) + " IST" : "–");
  const plainPurpose = { gate: "Full pre-merge check", only: "One package or test", box: "On-demand machine", capture: "Heavy capture", experiment: "Experiment", snapshot: "Warm start image" };
  const pp = (k) => plainPurpose[k] || k;

  const speedup = G.medianWall ? G.githubSeconds / G.medianWall : null;
  RK.check("total runs = pass + fail + other", T.pass + T.fail + T.error, T.runs);
  $("#brand-sub").textContent = `${T.runs} runs · ${day(D.first)} to ${day(D.last)}`;

  $("#mast").innerHTML = RK.mast({
    what: "Every run of the pre-merge check (and other jobs) on short-lived cloud machines: how long it took, what it cost, who ran it, for which task, and whether each machine was removed afterwards.",
    why: "You want work to move faster with fewer waits. This shows whether cloud machines really beat GitHub's check, what that costs, and that nothing is left running.",
    whyKeys: ["faster", "infra"],
    fresh: [{ t: `Run log: ${D.ledgerLines} lines, read ${day(D.builtAt)}` }, { t: `Prices: list prices checked ${D.ratesCheckedAt}`, old: (Date.now() - Date.parse(D.ratesCheckedAt)) > 30 * 864e5 }],
    one: G.medianWall ? `A full check took a median ${sec(G.medianWall)} s on cloud machines against ${G.githubSeconds} s on GitHub, for about ${money(G.medianUsd ?? 0)} a run.` : "No full check has passed yet; see Problems.",
    h1: G.medianWall ? `A full check finishes in ${sec(G.medianWall)} seconds,` : `${T.runs} runs logged so far,`,
    rest: G.medianWall ? `${speedup.toFixed(1)}× faster than GitHub, about ${money(G.medianUsd ?? 0)} each.` : "none of them a passing full check yet.",
    kpis: [
      { label: "Median full check", value: Math.round(G.medianWall ?? 0), unit: "s", c: "m", d: `GitHub took ${G.githubSeconds} s on the same kind of change` },
      { label: "Runs", value: T.runs, c: "m", d: `${T.pass} passed · ${T.fail} found failures · ${T.error} could not finish` },
      { label: "Estimated cost, all runs", text: money(T.usd), count: false, c: "e", d: `${f.n(T.boxSeconds)} machine-seconds at list price` },
      { label: "Waiting saved vs GitHub", value: G.savedTotalMin ?? 0, dec: 1, unit: "min", c: "d", d: `${G.passed} passing full checks` },
      { label: "Machines not removed", value: T.deletesFailed, c: "m", d: T.teardownProblems ? `${T.teardownProblems} run(s) need a look` : "every machine was deleted" },
    ],
  });

  /* 1 · speed */
  const raceRows = [
    { label: "GitHub", sub: `its own check, same commit, ${G.githubMeasuredAt || "measured"}`, total: G.githubSeconds, unit: "s", segs: [{ v: G.githubSeconds, color: "base", tip: `GitHub: ${G.githubSeconds} s` }] },
  ];
  if (G.medianWall) raceRows.push({ label: "Cloud machines", sub: "median of passing full checks", total: Math.round(G.medianWall), unit: "s", segs: [{ v: G.medianSetup ?? 0, color: "c4", tip: `Getting ready (machines, code, install): ${sec(G.medianSetup)} s` }, { v: Math.max(0, G.medianWall - (G.medianSetup ?? 0)), color: "c1", tip: `Checks and tests: ${sec(G.medianWall - (G.medianSetup ?? 0))} s` }] });
  const tp = Object.entries(D.byTransport).map(([k, v]) => ({ k, n: v.length, setup: v.reduce((a, x) => a + x.setup, 0) / v.length, wall: v.reduce((a, x) => a + (x.wall ?? 0), 0) / v.length }));
  const TPN = { "upload-fanout": "Uploaded once, shared between machines", upload: "Uploaded to every machine", snapshot: "Warm image + changes only" };
  $("#g1").innerHTML =
    RK.panel({ id: "p-race", tab: "Cloud vs GitHub", why: ["faster"], title: G.medianWall ? `The same check finishes ${speedup.toFixed(1)}× sooner on cloud machines` : "No passing full check yet", cap: "Seconds from start to the last result, not counting time spent queued behind other runs. Cloud bar: amber = getting the machines ready, blue = the checks. Plays at the real ratio.", meta: `<span class="legend"><span><i style="background:var(--c4)"></i>Getting ready</span><span><i style="background:var(--c1)"></i>Checks</span></span>`,
      body: RK.race(raceRows, { gap: `${cf("m", "times from the run log")} <button class="btn replay" onclick="RK.replayRace()">Replay ↻</button>` }), src: [{ t: "Run log", path: "remote-runs ledger.jsonl" }], drawer: "gates", drawerLabel: "Every full check", w: 10, wm: 12, ws: 8 }) +
    RK.panel({ id: "p-transport", tab: "Getting code in", why: ["faster"], title: tp.length ? `Getting ready took ${sec(Math.min(...tp.map((x) => x.setup)))} s at best` : "No transport measured yet", cap: "Average seconds until the slowest machine was ready to run checks, by how the code reached the machines. Shorter is better.",
      body: tp.length ? RK.hbars(tp.map((x) => ({ label: TPN[x.k] || x.k, sub: `${x.n} run(s)`, value: x.setup, color: x.k === "snapshot" ? "c3" : "c2", text: `${sec(x.setup)}<small>s</small>` }))) : `<p class="okline">Nothing yet.</p>`, src: [{ t: "Run log" }], w: 6, wm: 12, ws: 8 });

  /* 2 · cost and who */
  const bars = (rows, color, label) => RK.hbars(rows.slice(0, 6).map((g) => ({ label: label(g.key), sub: `${g.runs} run(s) · ${f.min(g.wall / 60)} min`, value: g.usd, color, text: money(g.usd), tip: `${label(g.key)}\n${g.runs} runs · ${money(g.usd)} · ready ${sec(g.setup)} s · checks ${sec(g.compute)} s` })));
  const moreRows = (rows, label) => rows.length > 6 ? { label: "See more", count: rows.length - 6, html: RK.table([{ k: "key", label: "Name", fmt: (v) => esc(label(v)) }, { k: "runs", label: "Runs", num: true }, { k: "usd", label: "Dollars", num: true, fmt: money }], rows.slice(6)) } : undefined;
  $("#g2").innerHTML =
    RK.panel({ id: "p-ticket", tab: "By task", why: ["infra"], title: D.byTicket[0] ? `${esc(D.byTicket[0].key)} used the most: ${money(D.byTicket[0].usd)}` : "No runs yet", cap: "Estimated dollars per task (from the branch name). Hover for time.", body: bars(D.byTicket, "c1", (k) => (k === "none" ? "No task named" : k)), more: moreRows(D.byTicket, (k) => k), w: 4, wm: 6, ws: 8 }) +
    RK.panel({ id: "p-agent", tab: "By who ran it", why: ["board"], title: D.byAgent[0] ? `${esc(D.byAgent[0].key)} ran the most` : "No runs yet", cap: "Estimated dollars per agent or chat session.", body: bars(D.byAgent, "c2", (k) => k), more: moreRows(D.byAgent, (k) => k), w: 4, wm: 6, ws: 8 }) +
    RK.panel({ id: "p-purpose", tab: "By kind of job", why: ["infra"], title: "What the machines were used for", cap: "Estimated dollars per kind of job.", body: bars(D.byPurpose, "c3", pp), w: 4, wm: 6, ws: 8 }) +
    RK.panel({ id: "p-day", tab: "By day", why: ["infra"], title: D.byDay.length ? `${money(D.byDay.at(-1).usd)} on the latest day` : "No runs yet", cap: "Estimated dollars per day (UTC). The daily notice line and hard stop are in the settings table.", body: RK.hbars(D.byDay.map((g) => ({ label: g.key, sub: `${g.runs} run(s)`, value: g.usd, color: "c4", text: money(g.usd) }))), w: 4, wm: 6, ws: 8 }) +
    RK.panel({ id: "p-split", tab: "Ready vs checks", why: ["faster"], title: `Getting ready was ${T.setup + T.compute ? Math.round((T.setup / (T.setup + T.compute)) * 100) : 0}% of the time`, cap: "Seconds across all runs: preparing machines and code versus running the checks.", body: RK.ribbon([{ label: "Getting ready", value: T.setup, color: "c4", text: `${sec(T.setup)} s` }, { label: "Checks", value: T.compute, color: "c1", text: `${sec(T.compute)} s` }], { tall: true }), w: 4, wm: 6, ws: 8 });

  /* 3 · problems and estimates */
  const est = D.estimates.slice(-8);
  $("#g3").innerHTML =
    RK.panel({ id: "p-fail", tab: "Failures", why: ["faster"], tone: D.failures.length ? "warn" : "", title: D.failures.length ? `${D.failures.length} run(s) did not pass` : "Every run passed", cap: "Newest first. A check that found a problem (expected sometimes), a run that could not finish, or one stopped on purpose.",
      body: D.failures.length ? `<ul class="rk">${D.failures.slice(-4).reverse().map((x) => `<li><span class="t">${esc(pp(x.purpose))} · ${esc(x.result === "fail" ? "checks failed" : "could not finish")}</span><span class="r">${day(x.start)}</span><span class="s">${esc(x.what)} · ${esc(x.agent)}</span></li>`).join("")}</ul>` : `<p class="okline">Nothing to look at.</p>`, drawer: "fails", drawerLabel: "All failures", w: 6, wm: 6, ws: 8 }) +
    RK.panel({ id: "p-teardown", tab: "Machines removed", why: ["infra"], tone: T.teardownProblems ? "risk" : "", title: T.deletesFailed ? `${T.deletesFailed} machine(s) could not be deleted` : "Every machine was deleted after its run", cap: "Each run deletes its machines and then lists what is left. Anything unclear is charged as still running.",
      body: T.teardownProblems ? `<ul class="rk">${D.problems.map((p) => `<li><span class="t">${p.failed.length ? `${p.failed.length} delete(s) failed` : p.leftover === "unknown" ? "Could not confirm" : "Cost not confirmed"}</span><span class="r">${day(p.start)}</span><span class="s">Run the sweep to remove anything left.</span></li>`).join("")}</ul>` : `<p class="okline">${T.boxes} machines created, ${T.boxes} deleted.${cf("m", "delete calls and a list afterwards")}</p>`, w: 5, wm: 6, ws: 8 }) +
    RK.panel({ id: "p-est", tab: "Estimate vs actual", why: ["faster"], title: est.length ? `Runs took ${f.n(est.reduce((a, x) => a + x.ratio, 0) / est.length, 2)}× their estimate on average` : "No estimates yet", cap: "Each run is given an expected time (median of earlier runs). Grey dot = estimate, dark dot = real seconds.",
      body: est.length ? RK.dumbbell(est.map((x) => ({ label: `${pp(x.purpose)}`, a: x.estimate, b: x.actual, unit: "s", fmt: (v) => f.n(v) }))) : "", w: 5, wm: 12, ws: 8 });

  RK.drawers.gates = { title: "Every passing full check", sub: "seconds and estimated dollars", body: RK.table([{ k: "start", label: "Started", fmt: day }, { k: "transport", label: "Code sent as" }, { k: "setup", label: "Ready s", num: true }, { k: "compute", label: "Checks s", num: true }, { k: "wall", label: "Total s", num: true }, { k: "usd", label: "Dollars", num: true, fmt: money }], G.runs) };
  RK.drawers.fails = { title: "All runs that did not pass", body: RK.table([{ k: "start", label: "Started", fmt: day }, { k: "purpose", label: "Kind", fmt: (v) => esc(pp(v)) }, { k: "ticket", label: "Task" }, { k: "agent", label: "Who" }, { k: "what", label: "What failed" }], D.failures, { search: true }) };
  RK.drawers.runs = { title: "All runs", sub: "from the run log", body: RK.table([{ k: "start", label: "Started", fmt: day }, { k: "purpose", label: "Kind", fmt: (v) => esc(pp(v)) }, { k: "ticket", label: "Task" }, { k: "agent", label: "Who" }, { k: "result", label: "Result" }, { k: "wall", label: "Seconds", num: true }, { k: "boxes", label: "Machines", num: true }, { k: "usd", label: "Dollars", num: true, fmt: money }, { k: "teardown", label: "Removed" }], D.runsTable, { search: true }) };
  $("#src-line").innerHTML = `The run log written by every cloud run (${D.ledgerLines} lines), read ${day(D.builtAt)}. Prices: list prices from the provider's page, checked ${esc(D.ratesCheckedAt)}. <button class="btn-link" data-drawer="runs">All runs ↗</button>`;
  $("#corr").textContent = `GitHub's time is ${G.githubSeconds} s, measured on the same commit (${G.githubMeasuredAt || "date not recorded"}); an earlier note used 489 s from a different commit. ` +
    (D.corrections.length ? `${D.corrections.length} run line(s) amended after the fact (queue time recorded before the run log had that field).` : "No run lines amended.");
  RK.init();
})();
