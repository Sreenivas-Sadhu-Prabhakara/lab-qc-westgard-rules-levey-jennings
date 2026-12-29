// node --test : exercises assets/qc.js, the same file the page loads.
const test = require("node:test");
const assert = require("node:assert/strict");
const Q = require("../assets/qc.js");

const NOW = "2026-12-20T10:00:00+05:30";

function ok(r) { assert.ok(r.ok, JSON.stringify(r.errors)); return r; }

// Glucose, two levels. L1 mean 100 SD 2; L2 mean 250 SD 5. Targets from 1 Nov 2026.
function lab() {
  let s = Q.emptyState();
  s = Q.addAnalyte(s, ok(Q.buildAnalyte(s, { name: "Glucose", unit: "mg/dL" })).analyte);
  const a = s.analytes[0].id;
  s = Q.addControl(s, ok(Q.buildControl(s, { analyteId: a, level: "Level 1", lot: "L1-2026" })).control);
  s = Q.addControl(s, ok(Q.buildControl(s, { analyteId: a, level: "Level 2", lot: "L2-2026" })).control);
  const [c1, c2] = s.controls.map((c) => c.id);
  s = Q.append(s, ok(Q.buildTarget(s, { controlId: c1, from: "2026-11-01", mean: "100", sd: "2", source: "insert" }, NOW)).entry);
  s = Q.append(s, ok(Q.buildTarget(s, { controlId: c2, from: "2026-11-01", mean: "250", sd: "5", source: "insert" }, NOW)).entry);
  return { s, a, c1, c2 };
}
function run(L, date, v1, v2, runNo = "1") {
  const values = {};
  if (v1 !== undefined) values[L.c1] = v1;
  if (v2 !== undefined) values[L.c2] = v2;
  L.s = Q.append(L.s, ok(Q.buildRun(L.s, { analyteId: L.a, runDate: date, runNo, values }, NOW)).entry);
  return L.s.log[L.s.log.length - 1].runId;
}
function judged(L, runId) { return Q.evaluate(L.s).runs[runId]; }
function rules(r) { return r.violations.map((v) => v.rule + " / " + v.scope).sort(); }
const day = (n) => "2026-11-" + String(n).padStart(2, "0");

/* Hazard 5: a typed number read as a different number */
test("numbers: thousands grouping accepted, decimal commas and misplaced groups refused", () => {
  assert.equal(Q.parseNumber("1,00,000").text, "100000");
  assert.equal(Q.parseNumber("100,000").text, "100000");
  assert.equal(Q.parseNumber("12,34,567.5").text, "1234567.5");
  assert.equal(Q.parseNumber("98.50").text, "98.50");
  assert.equal(Q.parseNumber("-3.2").text, "-3.2");
  for (const bad of ["1,5", "1,00,00", "80,50", "1e5", "12..3", "abc", "10,0000"]) {
    const r = Q.parseNumber(bad);
    assert.equal(r.ok, false, bad);
    assert.match(r.error, new RegExp(bad.replace(/\./g, "\\.")));
  }
  assert.equal(Q.parseNumber("  ").error, "empty");
});

/* Hazard 1: a boundary decided by float error */
test("boundaries: exactly on a limit does not exceed it, decided in exact decimals", () => {
  assert.equal(Q.classify("106", "100", "2").b3, false);
  assert.equal(Q.classify("106.01", "100", "2").b3, true);
  assert.equal(Q.classify("94", "100", "2").b3, false);
  // (0.4 − 0.1) / 0.1 is 3.0000000000000004 in binary floats: a float engine would call this 1-3s.
  assert.ok((0.4 - 0.1) / 0.1 > 3);
  assert.equal(Q.classify("0.4", "0.1", "0.1").b3, false);
  assert.equal(Q.classify("104", "100", "2").b2, false);
  assert.equal(Q.classify("102", "100", "2").b1, false);
  assert.equal(Q.classify("100", "100", "2").side, 0);
});

test("1-3s rejects; 1-2s alone only warns", () => {
  const L = lab();
  const r1 = run(L, day(2), "106.5", "250");
  const r2 = run(L, day(3), "95.5", "250"); // −2.25SD: opposite side to run 1, so no 2-2s
  assert.equal(judged(L, r1).status, "reject");
  assert.deepEqual(rules(judged(L, r1)), ["1-3s / within run"]);
  assert.equal(judged(L, r2).status, "warning");
  assert.deepEqual(judged(L, r2).violations, []);
});

test("2-2s within a run across controls, and across runs on one control; not on opposite sides", () => {
  const L = lab();
  const w = run(L, day(2), "104.2", "260.5");
  assert.ok(rules(judged(L, w)).includes("2-2s / within run, across controls"));
  const L2 = lab();
  run(L2, day(2), "104.2", "250");
  const x = run(L2, day(3), "104.4", "250");
  assert.deepEqual(rules(judged(L2, x)), ["2-2s / across runs, same control"]);
  const L3 = lab();
  run(L3, day(2), "104.2", "250");
  const y = run(L3, day(3), "95.8", "250");
  assert.equal(judged(L3, y).status, "warning");
});

test("R-4s within a run only, never across runs", () => {
  const L = lab();
  const r = run(L, day(2), "104.1", "239.9");
  assert.deepEqual(rules(judged(L, r)), ["R-4s / within run"]);
  const L2 = lab();
  run(L2, day(2), "104.1", "250");
  const r2 = run(L2, day(3), "95.9", "250");
  assert.equal(judged(L2, r2).violations.length, 0);
});

test("4-1s on one control over four runs, and across controls over two runs", () => {
  const L = lab();
  ["102.5", "102.1", "103", "102.2"].forEach((v, i) => run(L, day(i + 2), v, "250"));
  const last = Q.evaluate(L.s).order[L.a].slice(-1)[0];
  assert.deepEqual(rules(judged(L, last)), ["4-1s / across runs, same control"]);
  const third = Q.evaluate(L.s).order[L.a][2];
  assert.equal(judged(L, third).status, "accept");
  const L2 = lab();
  run(L2, day(2), "102.5", "255.5");
  const r = run(L2, day(3), "102.5", "256");
  assert.deepEqual(rules(judged(L2, r)), ["4-1s / across controls"]);
});

test("10x: ten on one side; a value exactly on the mean breaks the run", () => {
  const L = lab();
  for (let i = 0; i < 9; i++) run(L, day(i + 2), "100.5", "250");
  const tenth = run(L, day(11), "100.1", "250");
  assert.deepEqual(rules(judged(L, tenth)), ["10x / across runs, same control"]);
  const L2 = lab();
  for (let i = 0; i < 4; i++) run(L2, day(i + 2), "100.5", "251");
  const fifth = run(L2, day(6), "100.5", "251");
  assert.deepEqual(rules(judged(L2, fifth)), ["10x / across controls"]);
  const L3 = lab();
  for (let i = 0; i < 9; i++) run(L3, day(i + 2), i === 4 ? "100" : "100.5", "250");
  const r = run(L3, day(11), "100.5", "250");
  assert.equal(judged(L3, r).status, "accept");
});

/* Hazard 3: a missing level read as in control */
test("a run missing an expected level is INCOMPLETE, never accept", () => {
  const L = lab();
  const r = run(L, day(2), "100", undefined);
  assert.equal(judged(L, r).status, "incomplete");
  assert.deepEqual(judged(L, r).missing, [L.c2]);
  assert.match(Q.STATUS_TEXT.incomplete, /not recorded/);
  // but a rejection still wins over incomplete
  const r2 = run(L, day(3), "110", undefined);
  assert.equal(judged(L, r2).status, "reject");
});

/* Hazard 4: recording order or corrections changing what the rules see */
test("replay order: a run recorded late judges the same as one recorded in order", () => {
  const vals = ["102.5", "102.1", "103", "102.2"];
  const A = lab(); vals.forEach((v, i) => run(A, day(i + 2), v, "250"));
  const B = lab(); [0, 1, 3, 2].forEach((i) => run(B, day(i + 2), vals[i], "250"));
  const st = (L) => { const ev = Q.evaluate(L.s); return ev.order[L.a].map((id) => ev.runs[id].entry.runDate + ":" + ev.runs[id].status + ":" + rules(ev.runs[id])); };
  assert.deepEqual(st(B), st(A));
  assert.match(st(B)[3], /reject/);
});

test("corrections supersede, keep their history, and need a reason; withdrawn runs leave the windows", () => {
  const L = lab();
  run(L, day(2), "104.2", "250");
  const r = run(L, day(3), "104.4", "250");
  assert.equal(judged(L, r).status, "reject");
  assert.equal(Q.buildRun(L.s, { runId: r, analyteId: L.a, runDate: day(3), runNo: "1", values: { [L.c1]: "101.4", [L.c2]: "250" } }, NOW).ok, false);
  L.s = Q.append(L.s, ok(Q.buildRun(L.s, { runId: r, analyteId: L.a, runDate: day(3), runNo: "1", values: { [L.c1]: "101.4", [L.c2]: "250" }, reason: "transcription: 101.4 read as 104.4" }, NOW)).entry);
  const j = judged(L, r);
  assert.equal(j.status, "accept");
  assert.equal(j.versions.length, 2);
  assert.equal(L.s.log.filter((e) => e.kind === "run").length, 3, "the original stays in the log");
  const first = Q.evaluate(L.s).order[L.a][0];
  L.s = Q.append(L.s, ok(Q.buildWithdraw(L.s, { runId: first, reason: "wrong analyser" }, NOW)).entry);
  assert.equal(Q.evaluate(L.s).order[L.a].length, 1);
  assert.equal(Q.buildRun(L.s, { runId: first, analyteId: L.a, runDate: day(2), runNo: "1", values: { [L.c1]: "100" }, reason: "x" }, NOW).ok, false);
});

test("values from a rejected run still count in later rule windows", () => {
  const L = lab();
  const r1 = run(L, day(2), "104.2", "264");   // L1 +2.1SD, L2 +2.8SD: 2-2s within the run
  assert.equal(judged(L, r1).status, "reject");
  const r2 = run(L, day(3), "104.3", "250");
  assert.ok(rules(judged(L, r2)).includes("2-2s / across runs, same control"));
});

/* Hazard 2: a target revised later re-judging history, or the wrong target applied */
test("targets apply forward only; each value is judged against the target in force on its run date", () => {
  const L = lab();
  const old = run(L, day(10), "104.5", "250");
  assert.equal(judged(L, old).status, "warning");
  const back = Q.buildTarget(L.s, { controlId: L.c1, from: day(5), mean: "103", sd: "3", source: "lab 20 runs" }, NOW);
  assert.equal(back.ok, false);
  assert.match(back.errors.join(" "), /later date/);
  L.s = Q.append(L.s, ok(Q.buildTarget(L.s, { controlId: L.c1, from: day(11), mean: "103", sd: "3", source: "lab 20 runs" }, NOW)).entry);
  assert.equal(judged(L, old).status, "warning", "history unchanged");
  assert.equal(judged(L, old).obs[0].mean, "100");
  const late = run(L, day(9), "104.5", "250");
  assert.equal(judged(L, late).obs[0].mean, "100", "back-dated run uses the older target");
  const now = run(L, day(12), "104.5", "250");
  assert.equal(judged(L, now).obs[0].mean, "103");
  assert.equal(judged(L, now).status, "accept");
  assert.equal(Q.buildRun(L.s, { analyteId: L.a, runDate: "2026-10-30", runNo: "1", values: { [L.c1]: "100" } }, NOW).ok, false, "no target in force");
});

test("run entry refuses future dates, duplicates, SD ≤ 0, unknown controls and blank runs", () => {
  const L = lab();
  assert.equal(Q.buildRun(L.s, { analyteId: L.a, runDate: "2026-12-21", runNo: "1", values: { [L.c1]: "100" } }, NOW).ok, false);
  run(L, day(2), "100", "250");
  assert.equal(Q.buildRun(L.s, { analyteId: L.a, runDate: day(2), runNo: "1", values: { [L.c1]: "100" } }, NOW).ok, false);
  assert.equal(Q.buildRun(L.s, { analyteId: L.a, runDate: day(2), runNo: "2", values: { [L.c1]: "100" } }, NOW).ok, true);
  assert.equal(Q.buildRun(L.s, { analyteId: L.a, runDate: day(3), runNo: "1", values: {} }, NOW).ok, false);
  assert.equal(Q.buildRun(L.s, { analyteId: L.a, runDate: day(3), runNo: "1", values: { zz: "1" } }, NOW).ok, false);
  assert.equal(Q.buildRun(L.s, { analyteId: L.a, runDate: day(3), runNo: "1", values: { [L.c1]: "1,5" } }, NOW).ok, false);
  assert.equal(Q.buildTarget(L.s, { controlId: L.c1, from: "2026-12-01", mean: "100", sd: "0", source: "x" }, NOW).ok, false);
  assert.equal(Q.buildTarget(L.s, { controlId: L.c1, from: "2026-12-01", mean: "100", sd: "2", source: "" }, NOW).ok, false);
  assert.equal(Q.buildTarget(L.s, { controlId: L.c1, from: "2026-12-01", mean: "100", sd: "2", source: "x", refMean: "101" }, NOW).ok, false, "reference mean needs a source");
});

test("look-alike names are one thing", () => {
  const L = lab();
  assert.equal(Q.buildAnalyte(L.s, { name: " glucose ", unit: "mg/dL" }).ok, false);
  assert.equal(Q.buildAnalyte(L.s, { name: "Glu-cose", unit: "mg/dL" }).ok, false);
  assert.equal(Q.buildControl(L.s, { analyteId: L.a, level: "level1", lot: "l1 2026" }).ok, false);
  assert.equal(Q.buildControl(L.s, { analyteId: L.a, level: "Level 1", lot: "L1-2027" }).ok, true);
});

/* Hazard 6: statistics that reassure falsely */
test("monthly mean, SD, CV and bias against a hand calculation; rejected runs excluded and counted", () => {
  const L = lab();
  L.s = Q.append(L.s, ok(Q.buildTarget(L.s, { controlId: L.c2, from: "2026-12-01", mean: "250", sd: "5", source: "insert", refMean: "248", refSource: "peer report Nov" }, NOW)).entry);
  ["98", "100", "102", "104"].forEach((v, i) => run(L, day(i + 2), v, "250"));
  run(L, day(20), "110", "250"); // 1-3s: excluded
  const rows = Q.monthStats(L.s, Q.evaluate(L.s), "2026-11");
  const r1 = rows.find((r) => r.controlId === L.c1);
  assert.equal(r1.n, 4); assert.equal(r1.excluded, 1);
  assert.equal(r1.mean, 101);
  assert.ok(Math.abs(r1.sd - Math.sqrt(20 / 3)) < 1e-12); // 2.58199
  assert.ok(Math.abs(r1.cv - Math.sqrt(20 / 3) / 101 * 100) < 1e-12); // 2.5564 %
  assert.equal(r1.bias, null, "no reference mean: no bias, never 0");
  assert.match(r1.notes.join(" "), /no peer/);
  ["249", "251", "247.5"].forEach((v, i) => run(L, "2026-12-0" + (i + 1), "100", v));
  const d = Q.monthStats(L.s, Q.evaluate(L.s), "2026-12").find((r) => r.controlId === L.c2);
  assert.ok(Math.abs(d.mean - 249.1666666666) < 1e-9);
  assert.ok(Math.abs(d.bias - (249.16666666666666 - 248) / 248 * 100) < 1e-9); // +0.4704 %
  const one = Q.monthStats(L.s, Q.evaluate(L.s), "2026-12").find((r) => r.controlId === L.c1);
  assert.equal(one.n, 3);
  assert.equal(Q.monthStats(L.s, Q.evaluate(L.s), "2026-10").length, 0);
});

test("SD stays exact for large values with tiny spread (no cancellation)", () => {
  let s = Q.emptyState();
  s = Q.addAnalyte(s, { name: "Platelets", unit: "/µL" });
  s = Q.addControl(s, { analyteId: s.analytes[0].id, level: "N", lot: "P1", expiry: "", active: true });
  s = Q.append(s, ok(Q.buildTarget(s, { controlId: "c1", from: "2026-11-01", mean: "10,00,00,000.000", sd: "1", source: "x" }, NOW)).entry);
  ["100000000.001", "100000000.002", "100000000.003"].forEach((v, i) => { s = Q.append(s, ok(Q.buildRun(s, { analyteId: "a1", runDate: day(i + 2), runNo: "1", values: { c1: v } }, NOW)).entry); });
  const r = Q.monthStats(s, Q.evaluate(s), "2026-11")[0];
  assert.ok(Math.abs(r.sd - 0.001) < 1e-12, String(r.sd));
});

test("EQAS: SDI, % deviation and the ISO 13528 band, with the boundaries as that standard states them", () => {
  const e = (result, peerSd = "2.5") => Q.eqasEval({ result, peerMean: "100", peerSd });
  assert.equal(e("105").sdi, 2); assert.equal(e("105").band, "satisfactory");
  assert.equal(e("105").dev, 5);
  assert.equal(e("106").band, "questionable");
  assert.equal(e("107.5").band, "unsatisfactory", "|z| = 3.0 is unsatisfactory in ISO 13528");
  assert.equal(e("92.5").band, "unsatisfactory");
  const n = e("105", "");
  assert.equal(n.sdi, null); assert.equal(n.band, "");
  const L = lab();
  assert.equal(Q.buildEqas(L.s, { analyteId: L.a, scheme: "", sample: "C1", date: day(3), result: "1", peerMean: "1" }, NOW).ok, false);
  assert.equal(Q.buildEqas(L.s, { analyteId: L.a, scheme: "S", sample: "C1", date: day(3), result: "1", peerMean: "1", verdict: "passed" }, NOW).ok, false);
  const g = ok(Q.buildEqas(L.s, { analyteId: L.a, scheme: "S", sample: "C1", date: day(3), result: "101", peerMean: "100", peerSd: "2", verdict: "acceptable" }, NOW));
  L.s = Q.append(L.s, g.entry);
  const id = Q.effectiveEqas(L.s)[0].id;
  L.s = Q.append(L.s, ok(Q.buildEqas(L.s, { eqasId: id, analyteId: L.a, scheme: "S", sample: "C1", date: day(3), result: "110", peerMean: "100", peerSd: "2", verdict: "not acceptable", reason: "typo" }, NOW)).entry);
  assert.equal(Q.effectiveEqas(L.s).length, 1);
  assert.equal(Q.effectiveEqas(L.s)[0].entry.result, "110");
});

/* Hazard 7: a damaged file opened as empty */
test("validateState refuses damaged files and accepts a good one", () => {
  const L = lab(); run(L, day(2), "100", "250");
  assert.deepEqual(Q.validateState(JSON.parse(JSON.stringify(L.s))), []);
  assert.ok(Q.validateState(null).length);
  assert.ok(Q.validateState({ v: 1, analytes: [], controls: [] }).length);
  const bad = JSON.parse(JSON.stringify(L.s)); bad.log[2].values[0].value = "1,5";
  assert.match(Q.validateState(bad).join(), /damaged run value/);
  const order = JSON.parse(JSON.stringify(L.s)); order.log[1].seq = 1;
  assert.match(Q.validateState(order).join(), /out of order/);
  const orphan = JSON.parse(JSON.stringify(L.s)); orphan.log.push({ seq: 99, kind: "action", runId: "nope", text: "x", recordedAt: NOW }); orphan.nextSeq = 100;
  assert.match(Q.validateState(orphan).join(), /not earlier/);
});

test("append never mutates the state it is given", () => {
  const L = lab(); const before = JSON.stringify(L.s);
  Q.append(L.s, ok(Q.buildRun(L.s, { analyteId: L.a, runDate: day(2), runNo: "1", values: { [L.c1]: "100" } }, NOW)).entry);
  assert.equal(JSON.stringify(L.s), before);
});

/* Review: a group that starts with 0 is not a thousands separator. "0,123" is a decimal comma
   (0.123), never 123. */
test("numbers: a comma group with a leading zero is refused, not read as thousands", () => {
  for (const bad of ["0,123", "00,123", "0,100,000", "-0,250"]) {
    const r = Q.parseNumber(bad);
    assert.equal(r.ok, false, bad + " read as " + r.text);
  }
  assert.equal(Q.parseNumber("10,000").text, "10000");
  assert.equal(Q.parseNumber("1,000.5").text, "1000.5");
  assert.equal(Q.parseNumber("10,00,000").text, "1000000");
});
