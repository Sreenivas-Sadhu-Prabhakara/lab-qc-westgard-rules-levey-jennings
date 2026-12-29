/* lab-qc-westgard-rules-levey-jennings — the engine. Pure functions, no DOM, no clock, no network.
 * Runs in the browser (window.QC) and in node (module.exports) so the tests exercise the same code.
 *
 * Every rule decision is made on exact decimals (BigInt mantissa + scale), never on binary floats:
 * "exceeds mean + 3s" for mean 100, SD 2 and a result of 106 must be decided as "not exceeded".
 * Floats are used only for displayed statistics (SD needs a square root) and for chart positions.
 */
(function (root) {
  "use strict";

  /* ---- exact decimals ----------------------------------------------------------------- */
  // A decimal is { n: BigInt, s: scale } meaning n / 10^s.
  function dec(n, s) { return { n: n, s: s }; }
  function align(a, b) {
    var s = Math.max(a.s, b.s);
    return [a.n * 10n ** BigInt(s - a.s), b.n * 10n ** BigInt(s - b.s), s];
  }
  function sub(a, b) { var x = align(a, b); return dec(x[0] - x[1], x[2]); }
  function add(a, b) { var x = align(a, b); return dec(x[0] + x[1], x[2]); }
  function mulInt(a, k) { return dec(a.n * BigInt(k), a.s); }
  function cmp(a, b) { var x = align(a, b); return x[0] < x[1] ? -1 : x[0] > x[1] ? 1 : 0; }
  function abs(a) { return a.n < 0n ? dec(-a.n, a.s) : a; }
  function sign(a) { return a.n > 0n ? 1 : a.n < 0n ? -1 : 0; }
  function isZero(a) { return a.n === 0n; }
  function decToString(a) {
    var neg = a.n < 0n, t = (neg ? -a.n : a.n).toString();
    if (a.s > 0) { while (t.length <= a.s) t = "0" + t; t = t.slice(0, t.length - a.s) + "." + t.slice(t.length - a.s); }
    return (neg ? "-" : "") + t;
  }
  function decToNumber(a) { return Number(decToString(a)); }
  // a / b as a float, from exact operands (used for z-scores on charts and for display only).
  function ratio(a, b) { var x = align(a, b); return Number(x[0]) / Number(x[1]); }

  /* ---- typed numbers ------------------------------------------------------------------ */
  // Accepts 1234.5, 1,234.5 (international) and 1,23,456.5 (Indian). A comma is accepted ONLY as a
  // well-formed thousands separator: "1,5" (decimal comma), "1,00,00" and "80,50" are refused, never
  // silently read as 15, 10000 or 8050.
  // The first group never starts with 0: "0,123" is a decimal comma (0.123), not 123.
  var INTL = /^[1-9]\d{0,2}(,\d{3})+$/;
  var INDIAN = /^[1-9]\d?(,\d{2})*,\d{3}$/;
  function parseNumber(text) {
    var t = String(text == null ? "" : text).trim();
    if (t === "") return { ok: false, error: "empty" };
    var m = /^([+-]?)([0-9,]+)(?:\.([0-9]+))?$/.exec(t);
    if (!m) return { ok: false, error: "\"" + t + "\" is not a number" };
    var whole = m[2];
    if (whole.indexOf(",") >= 0) {
      if (!INTL.test(whole) && !INDIAN.test(whole)) {
        return { ok: false, error: "\"" + t + "\" has commas in the wrong places. Commas are read only as thousands separators (1,000 or 1,00,000); for a decimal use a full stop" };
      }
      whole = whole.replace(/,/g, "");
    }
    var frac = m[3] || "";
    var n = BigInt(whole + frac);
    if (m[1] === "-") n = -n;
    return { ok: true, value: dec(n, frac.length), text: decToString(dec(n, frac.length)) };
  }
  function D(text) { var r = parseNumber(text); if (!r.ok) throw new Error(r.error); return r.value; }

  /* ---- dates (civil calendar, no time zones) ------------------------------------------ */
  function parseDate(text) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(text || ""));
    if (!m) return null;
    var y = +m[1], mo = +m[2], d = +m[3];
    var dt = new Date(Date.UTC(y, mo - 1, d));
    if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
    return Math.round(dt.getTime() / 86400000); // whole day number
  }
  function daysBetween(a, b) { var x = parseDate(a), y = parseDate(b); return x === null || y === null ? null : y - x; }

  /* ---- names: one thing typed two ways is one thing ----------------------------------- */
  function nameKey(s) { return String(s || "").toLowerCase().replace(/[^a-z0-9]/g, ""); }

  /* ---- the register ------------------------------------------------------------------- */
  // state = { v:1, lab, analytes:[{id,name,unit}], controls:[{id,analyteId,level,lot,expiry,active}],
  //           log:[entry...], nextSeq }
  // The log is append-only. Nothing in it is ever edited or removed: a correction is a new "run" entry
  // carrying the same runId (and a reason); a withdrawal is a "withdraw" entry. Every run value carries a
  // snapshot of the mean and SD it was judged against, so a target revised later cannot re-judge history.
  function emptyState() { return { v: 1, lab: "", analytes: [], controls: [], log: [], nextSeq: 1 }; }
  function byId(list, id) { for (var i = 0; i < list.length; i++) if (list[i].id === id) return list[i]; return null; }
  function controlsOf(state, analyteId) { return state.controls.filter(function (c) { return c.analyteId === analyteId; }); }

  function targetsFor(state, controlId) {
    return state.log.filter(function (e) { return e.kind === "target" && e.controlId === controlId; })
      .sort(function (a, b) { return a.from < b.from ? -1 : a.from > b.from ? 1 : a.seq - b.seq; });
  }
  // The target in force on a date: the latest one whose "from" date is on or before it.
  function targetOn(state, controlId, date) {
    var t = null;
    targetsFor(state, controlId).forEach(function (e) { if (e.from <= date) t = e; });
    return t;
  }
  // Latest run date ever recorded for a control, counting withdrawn and superseded versions too.
  function lastRunDate(state, controlId) {
    var d = null;
    state.log.forEach(function (e) {
      if (e.kind === "run" && e.values.some(function (v) { return v.controlId === controlId; }) && (d === null || e.runDate > d)) d = e.runDate;
    });
    return d;
  }

  // Latest version of every record with an id field (runs: runId, EQAS: eqasId), minus withdrawn runs.
  function effective(state, kind, idField) {
    var latest = {}, versions = {}, gone = {};
    state.log.forEach(function (e) {
      if (e.kind === kind) { latest[e[idField]] = e; (versions[e[idField]] = versions[e[idField]] || []).push(e.seq); }
      if (e.kind === "withdraw" && e.target === kind) gone[e[idField] || e.id] = e;
    });
    var out = [];
    Object.keys(latest).forEach(function (k) {
      if (!gone[k]) out.push({ id: latest[k][idField], entry: latest[k], versions: versions[k] });
    });
    return out;
  }
  function effectiveRuns(state) { return effective(state, "run", "runId"); }
  function effectiveEqas(state) { return effective(state, "eqas", "eqasId"); }
  function withdrawals(state) { return state.log.filter(function (e) { return e.kind === "withdraw"; }); }

  /* ---- building entries (all validation lives here, so the UI cannot skip it) ---------- */
  function today(now) { return String(now).slice(0, 10); }
  function req(v) { return String(v == null ? "" : v).trim(); }

  function buildAnalyte(state, form) {
    var errors = [], name = req(form.name), unit = req(form.unit);
    if (!name) errors.push("Give the analyte a name.");
    if (!unit) errors.push("Give the unit results are reported in (for example mg/dL).");
    var clash = state.analytes.filter(function (a) { return nameKey(a.name) === nameKey(name); })[0];
    if (name && clash) errors.push("\"" + name + "\" is the same analyte as \"" + clash.name + "\" (case, spaces and punctuation ignored).");
    return errors.length ? { ok: false, errors: errors } : { ok: true, analyte: { name: name, unit: unit } };
  }

  function buildControl(state, form) {
    var errors = [], level = req(form.level), lot = req(form.lot), expiry = req(form.expiry);
    if (!byId(state.analytes, form.analyteId)) errors.push("Pick the analyte this control belongs to.");
    if (!level) errors.push("Give the control level (for example Level 1, Normal, Low).");
    if (!lot) errors.push("Give the control lot number from the vial or insert.");
    if (expiry && parseDate(expiry) === null) errors.push("The lot expiry date is not a valid date.");
    var clash = controlsOf(state, form.analyteId).filter(function (c) { return nameKey(c.level) === nameKey(level) && nameKey(c.lot) === nameKey(lot); })[0];
    if (level && lot && clash) errors.push("This analyte already has " + clash.level + " lot " + clash.lot + " (case, spaces and punctuation ignored).");
    return errors.length ? { ok: false, errors: errors } : { ok: true, control: { analyteId: form.analyteId, level: level, lot: lot, expiry: expiry, active: true } };
  }

  function buildTarget(state, form, now) {
    var errors = [], c = byId(state.controls, form.controlId);
    if (!c) return { ok: false, errors: ["Pick a control lot."] };
    var from = req(form.from), source = req(form.source), refSource = req(form.refSource);
    if (parseDate(from) === null) errors.push("Give the date this mean and SD apply from.");
    var mean = parseNumber(form.mean), sd = parseNumber(form.sd);
    if (!mean.ok) errors.push("Mean: " + (mean.error === "empty" ? "required" : mean.error) + ".");
    if (!sd.ok) errors.push("SD: " + (sd.error === "empty" ? "required" : sd.error) + ".");
    else if (sign(sd.value) <= 0) errors.push("SD must be greater than zero.");
    if (!source) errors.push("Say where this mean and SD come from (for example: manufacturer insert, provisional; or lab-established from 20 runs, Oct 2026).");
    var ref = req(form.refMean) === "" ? null : parseNumber(form.refMean);
    if (ref && !ref.ok) errors.push("Reference mean: " + ref.error + ".");
    if (ref && ref.ok && !refSource) errors.push("Say where the reference mean comes from (peer group report, manufacturer insert).");
    var last = lastRunDate(state, c.id);
    if (from && last && from <= last) errors.push("Runs are already recorded for this lot up to " + last + ". A new mean and SD can only apply from a later date, so that past runs keep the target they were judged against.");
    if (errors.length) return { ok: false, errors: errors };
    return { ok: true, entry: { kind: "target", controlId: c.id, from: from, mean: mean.text, sd: sd.text, source: source,
      refMean: ref ? ref.text : "", refSource: ref ? refSource : "", recordedAt: now } };
  }

  // form = { runId?, analyteId, runDate, runNo, values: {controlId: text}, reason? }
  function buildRun(state, form, now) {
    var errors = [], a = byId(state.analytes, form.analyteId);
    if (!a) return { ok: false, errors: ["Pick the analyte."] };
    var date = req(form.runDate), runNo = req(form.runNo);
    var prior = null;
    if (form.runId) {
      prior = effectiveRuns(state).filter(function (r) { return r.id === form.runId; })[0];
      if (!prior) return { ok: false, errors: ["That run is not in the register (or was withdrawn), so it cannot be corrected."] };
      if (!req(form.reason)) errors.push("A correction needs a reason; it is printed beside the run.");
    }
    if (parseDate(date) === null) errors.push("Give the date the controls were run.");
    else if (date > today(now)) errors.push("The run date " + date + " is after today (" + today(now) + ").");
    if (!/^[1-9]\d?$/.test(runNo)) errors.push("Run number is a whole number from 1 to 99 (1 for the first run of the day).");
    var values = [], vals = form.values || {};
    controlsOf(state, a.id).forEach(function (c) {
      var t = req(vals[c.id]);
      if (t === "") return;
      var p = parseNumber(t);
      if (!p.ok) { errors.push(c.level + " lot " + c.lot + ": " + p.error + "."); return; }
      var tg = date && parseDate(date) !== null ? targetOn(state, c.id, date) : null;
      if (!tg) { if (parseDate(date) !== null) errors.push(c.level + " lot " + c.lot + " has no mean and SD in force on " + date + ". Set its target first."); return; }
      values.push({ controlId: c.id, value: p.text, mean: tg.mean, sd: tg.sd, targetSeq: tg.seq });
    });
    Object.keys(vals).forEach(function (k) {
      var c = byId(state.controls, k);
      if (req(vals[k]) !== "" && (!c || c.analyteId !== a.id)) errors.push("A value was given for a control that does not belong to " + a.name + ".");
    });
    if (!values.length && !errors.length) errors.push("Enter at least one control value.");
    var clash = effectiveRuns(state).filter(function (r) {
      return r.entry.analyteId === a.id && r.entry.runDate === date && String(r.entry.runNo) === runNo && r.id !== form.runId;
    })[0];
    if (clash) errors.push(a.name + " already has run " + runNo + " on " + date + ". Use the next run number, or correct that run.");
    if (errors.length) return { ok: false, errors: errors };
    var expected = prior ? prior.entry.expected.slice() :
      controlsOf(state, a.id).filter(function (c) { return c.active; }).map(function (c) { return c.id; });
    values.forEach(function (v) { if (expected.indexOf(v.controlId) < 0) expected.push(v.controlId); });
    var e = { kind: "run", runId: prior ? prior.id : null, analyteId: a.id, runDate: date, runNo: +runNo,
      expected: expected, values: values, recordedAt: now };
    if (prior) e.reason = req(form.reason);
    return { ok: true, entry: e };
  }

  function buildWithdraw(state, form, now) {
    var r = effectiveRuns(state).filter(function (x) { return x.id === form.runId; })[0];
    if (!r) return { ok: false, errors: ["That run is not in the register (or was already withdrawn)."] };
    if (!req(form.reason)) return { ok: false, errors: ["Withdrawing a run needs a reason; it stays in the log and on the evidence file."] };
    return { ok: true, entry: { kind: "withdraw", target: "run", runId: r.id, reason: req(form.reason), recordedAt: now } };
  }

  function buildAction(state, form, now) {
    var r = effectiveRuns(state).filter(function (x) { return x.id === form.runId; })[0];
    if (!r) return { ok: false, errors: ["That run is not in the register."] };
    if (!req(form.text)) return { ok: false, errors: ["Describe the corrective action taken."] };
    return { ok: true, entry: { kind: "action", runId: r.id, text: req(form.text), recordedAt: now } };
  }

  var VERDICTS = ["", "acceptable", "not acceptable", "not evaluated by provider"];
  function buildEqas(state, form, now) {
    var errors = [], a = byId(state.analytes, form.analyteId), prior = null;
    if (!a) return { ok: false, errors: ["Pick the analyte."] };
    if (form.eqasId) {
      prior = effectiveEqas(state).filter(function (r) { return r.id === form.eqasId; })[0];
      if (!prior) return { ok: false, errors: ["That EQAS result is not in the register."] };
      if (!req(form.reason)) errors.push("A correction needs a reason.");
    }
    var scheme = req(form.scheme), sample = req(form.sample), date = req(form.date);
    if (!scheme) errors.push("Name the EQAS / PT scheme or provider.");
    if (!sample) errors.push("Give the cycle / sample identifier from the provider's report.");
    if (parseDate(date) === null) errors.push("Give the date the EQAS sample was tested.");
    else if (date > today(now)) errors.push("The test date is after today.");
    var res = parseNumber(form.result), pm = parseNumber(form.peerMean);
    var psd = req(form.peerSd) === "" ? null : parseNumber(form.peerSd);
    if (!res.ok) errors.push("Your result: " + (res.error === "empty" ? "required" : res.error) + ".");
    if (!pm.ok) errors.push("Peer / assigned value: " + (pm.error === "empty" ? "required" : pm.error) + ".");
    if (psd && !psd.ok) errors.push("Peer SD: " + psd.error + ".");
    else if (psd && sign(psd.value) <= 0) errors.push("Peer SD must be greater than zero.");
    if (VERDICTS.indexOf(form.verdict || "") < 0) errors.push("Unknown provider verdict.");
    if (errors.length) return { ok: false, errors: errors };
    var e = { kind: "eqas", eqasId: prior ? prior.id : null, analyteId: a.id, scheme: scheme, sample: sample, date: date,
      result: res.text, peerMean: pm.text, peerSd: psd ? psd.text : "", verdict: form.verdict || "", recordedAt: now };
    if (prior) e.reason = req(form.reason);
    return { ok: true, entry: e };
  }

  // Master data: an analyte or control is never edited once created (the log is read against it).
  function addMaster(state, listName, prefix, obj) {
    var s = JSON.parse(JSON.stringify(state)), o = JSON.parse(JSON.stringify(obj));
    o.id = prefix + (s[listName].length + 1);
    while (byId(s[listName], o.id)) o.id += "x";
    s[listName].push(o);
    return s;
  }
  function addAnalyte(state, a) { return addMaster(state, "analytes", "a", a); }
  function addControl(state, c) { return addMaster(state, "controls", "c", c); }

  // Appends an entry, assigning seq (and runId/eqasId for a new record). Returns a NEW state; never mutates.
  function append(state, entry) {
    var s = JSON.parse(JSON.stringify(state)), e = JSON.parse(JSON.stringify(entry));
    e.seq = s.nextSeq++;
    if (e.kind === "run" && !e.runId) e.runId = "r" + e.seq;
    if (e.kind === "eqas" && !e.eqasId) e.eqasId = "q" + e.seq;
    s.log.push(e);
    return s;
  }

  /* ---- Westgard multirule ------------------------------------------------------------- */
  // Rule definitions as published by Westgard QC (westgard.com/mltirule.htm, read 29 Dec 2026).
  // "Exceeds" is strict: a result exactly ON mean ± k·SD does not exceed it.
  var RULES = {
    "1-3s": "one control measurement exceeds mean + 3SD or mean − 3SD",
    "2-2s": "two consecutive control measurements exceed the same mean + 2SD or the same mean − 2SD",
    "R-4s": "within one run, one control measurement exceeds mean + 2SD and another exceeds mean − 2SD",
    "4-1s": "four consecutive control measurements exceed the same mean + 1SD or the same mean − 1SD",
    "10x": "ten consecutive control measurements fall on the same side of the mean",
    "1-2s": "warning only: one control measurement exceeds mean ± 2SD; the run is not rejected on this alone"
  };

  function classify(value, mean, sd) {
    var v = D(value), m = D(mean), s = D(sd), d = sub(v, m), ad = abs(d);
    return { side: sign(d), b1: cmp(ad, s) > 0, b2: cmp(ad, mulInt(s, 2)) > 0, b3: cmp(ad, mulInt(s, 3)) > 0, z: ratio(d, s) };
  }
  function zText(z) { return (z > 0 ? "+" : "") + z.toFixed(2) + "SD"; }

  function orderedRuns(state, analyteId) {
    return effectiveRuns(state).filter(function (r) { return r.entry.analyteId === analyteId; }).sort(function (a, b) {
      var x = a.entry, y = b.entry;
      if (x.runDate !== y.runDate) return x.runDate < y.runDate ? -1 : 1;
      if (x.runNo !== y.runNo) return x.runNo - y.runNo;
      return a.versions[0] - b.versions[0];
    });
  }

  // Judges every effective run of every analyte, replaying runs in run-date order (not recording order).
  // Every recorded value counts in the across-run windows, including values from rejected runs:
  // dropping them could hide a 2-2s, 4-1s or 10x pattern. Withdrawn runs do not count.
  function evaluate(state) {
    var out = { runs: {}, order: {}, series: {} };
    state.analytes.forEach(function (a) {
      var ctl = controlsOf(state, a.id), rank = {};
      ctl.forEach(function (c, i) { rank[c.id] = i; out.series[c.id] = []; });
      var combined = [], runs = orderedRuns(state, a.id);
      out.order[a.id] = runs.map(function (r) { return r.id; });
      runs.forEach(function (r) {
        var e = r.entry, viol = [], seen = {};
        var obs = e.values.slice().sort(function (p, q) { return rank[p.controlId] - rank[q.controlId]; }).map(function (v) {
          return { controlId: v.controlId, value: v.value, mean: v.mean, sd: v.sd, targetSeq: v.targetSeq, cls: classify(v.value, v.mean, v.sd) };
        });
        function hit(rule, scope, ids, detail) {
          var k = rule + "|" + scope + "|" + ids.join(",");
          if (seen[k]) return; seen[k] = 1;
          viol.push({ rule: rule, scope: scope, controls: ids, detail: detail });
        }
        function run(sideTest, list, n) { // last n items of list all pass sideTest with one common non-zero side
          if (list.length < n) return 0;
          var w = list.slice(list.length - n), s = w[0].cls.side;
          if (s === 0) return 0;
          for (var i = 0; i < n; i++) if (w[i].cls.side !== s || !sideTest(w[i].cls)) return 0;
          return s;
        }
        obs.forEach(function (o) {
          var ser = out.series[o.controlId];
          var prev = ser.length ? ser[ser.length - 1] : null;
          ser.push({ runId: r.id, runDate: e.runDate, runNo: e.runNo, value: o.value, mean: o.mean, sd: o.sd, targetSeq: o.targetSeq, cls: o.cls });
          combined.push({ runId: r.id, controlId: o.controlId, cls: o.cls });
          if (o.cls.b3) hit("1-3s", "within run", [o.controlId], zText(o.cls.z));
          if (o.cls.b2 && prev && prev.cls.b2 && prev.cls.side === o.cls.side)
            hit("2-2s", "across runs, same control", [o.controlId], zText(prev.cls.z) + " in run of " + prev.runDate + ", then " + zText(o.cls.z));
          var s41 = run(function (c) { return c.b1; }, ser, 4);
          if (s41) hit("4-1s", "across runs, same control", [o.controlId], "last 4 values all " + (s41 > 0 ? "above +1SD" : "below −1SD"));
          var s10 = run(function () { return true; }, ser, 10);
          if (s10) hit("10x", "across runs, same control", [o.controlId], "last 10 values all " + (s10 > 0 ? "above" : "below") + " the mean");
          [[4, "4-1s", function (c) { return c.b1; }, " beyond 1SD"], [10, "10x", function () { return true; }, " of the mean"]].forEach(function (k) {
            var w = combined.slice(-k[0]), ids = {};
            w.forEach(function (x) { ids[x.controlId] = 1; });
            var s = Object.keys(ids).length > 1 ? run(k[2], combined, k[0]) : 0;
            if (s) hit(k[1], "across controls", Object.keys(ids).sort(function (p, q) { return rank[p] - rank[q]; }),
              "last " + k[0] + " measurements of this analyte, all on the " + (s > 0 ? "high" : "low") + " side" + k[3]);
          });
        });
        [1, -1].forEach(function (s) {
          var hi = obs.filter(function (o) { return o.cls.b2 && o.cls.side === s; });
          if (hi.length >= 2) hit("2-2s", "within run, across controls", hi.map(function (o) { return o.controlId; }), "both " + (s > 0 ? "above +2SD" : "below −2SD"));
        });
        var up = obs.filter(function (o) { return o.cls.b2 && o.cls.side > 0; }), dn = obs.filter(function (o) { return o.cls.b2 && o.cls.side < 0; });
        if (up.length && dn.length) hit("R-4s", "within run", [up[0].controlId, dn[0].controlId], zText(up[0].cls.z) + " and " + zText(dn[0].cls.z));
        var present = {}; obs.forEach(function (o) { present[o.controlId] = 1; });
        var missing = e.expected.filter(function (id) { return !present[id]; });
        var warn = obs.filter(function (o) { return o.cls.b2; }).map(function (o) { return o.controlId; });
        var status = viol.length ? "reject" : missing.length ? "incomplete" : warn.length ? "warning" : "accept";
        out.runs[r.id] = { runId: r.id, entry: e, versions: r.versions, obs: obs, violations: viol, missing: missing, warnings: warn, status: status };
      });
    });
    return out;
  }

  var STATUS_TEXT = {
    reject: "REJECT — a rejection rule was broken",
    incomplete: "INCOMPLETE — an expected control level was not recorded",
    warning: "Accept with 1-2s warning — no rejection rule broken",
    accept: "Accept — no rejection rule broken"
  };

  /* ---- monthly statistics --------------------------------------------------------------- */
  // Per control and per target version, for one calendar month of run dates. Values from REJECTED runs
  // are excluded (their count is reported); the SD is the sample SD (n − 1). Sums are exact; only the
  // final square root and divisions are floats.
  function monthStats(state, ev, month) {
    var groups = {}, order = [];
    state.analytes.forEach(function (a) {
      (ev.order[a.id] || []).forEach(function (id) {
        var r = ev.runs[id];
        if (r.entry.runDate.slice(0, 7) !== month) return;
        r.obs.forEach(function (o) {
          var k = o.controlId + "|" + o.targetSeq;
          if (!groups[k]) { groups[k] = { controlId: o.controlId, targetSeq: o.targetSeq, mean0: o.mean, sd0: o.sd, vals: [], excluded: 0 }; order.push(k); }
          if (r.status === "reject") groups[k].excluded++; else groups[k].vals.push(D(o.value));
        });
      });
    });
    return order.map(function (k) {
      var g = groups[k], n = g.vals.length, t = state.log.filter(function (e) { return e.seq === g.targetSeq; })[0];
      var row = { controlId: g.controlId, targetSeq: g.targetSeq, targetMean: g.mean0, targetSd: g.sd0, n: n, excluded: g.excluded,
        mean: null, sd: null, cv: null, bias: null, refMean: t && t.refMean ? t.refMean : "", refSource: t ? t.refSource : "", notes: [] };
      if (!n) { row.notes.push("no accepted values this month"); return row; }
      var s = Math.max.apply(null, g.vals.map(function (v) { return v.s; }));
      var N = g.vals.map(function (v) { return v.n * 10n ** BigInt(s - v.s); });
      var sum = N.reduce(function (p, q) { return p + q; }, 0n), sumSq = N.reduce(function (p, q) { return p + q * q; }, 0n);
      var scale = 10n ** BigInt(s), bn = BigInt(n);
      row.mean = Number(sum) / Number(bn * scale);
      if (n >= 2) {
        var num = bn * sumSq - sum * sum, den = bn * (bn - 1n) * scale * scale;
        row.sd = Math.sqrt(Number(num) / Number(den));
        if (sum !== 0n) row.cv = Math.abs(row.sd / row.mean) * 100; else row.notes.push("CV not defined: mean is zero");
      } else row.notes.push("SD and CV need at least 2 values");
      if (row.refMean) {
        var ref = D(row.refMean);
        if (isZero(ref)) row.notes.push("bias not defined: reference mean is zero");
        else { // exact: (sum/(n·10^s) − ref) / ref
          var refN = ref.n, refS = BigInt(ref.s);
          var diffNum = sum * 10n ** refS - refN * bn * scale, diffDen = refN * bn * scale;
          row.bias = Number(diffNum) / Number(diffDen) * 100;
        }
      } else row.notes.push("bias not computed: no peer / manufacturer reference mean entered for this target");
      return row;
    });
  }

  /* ---- EQAS / PT ---------------------------------------------------------------------- */
  // SDI = (your result − peer mean) / peer SD. Band = the conventional interpretation in ISO 13528:2022
  // cl. 9.4.2 (|z| ≤ 2 satisfactory; 2 < |z| < 3 questionable; |z| ≥ 3 unsatisfactory), applied to the
  // SD YOU entered. The provider's own verdict is recorded separately and is the one that counts.
  function eqasEval(e) {
    var d = sub(D(e.result), D(e.peerMean)), pm = D(e.peerMean), out = { dev: null, sdi: null, band: "" };
    if (!isZero(pm)) out.dev = ratio(d, pm) * 100;
    if (e.peerSd) {
      var s = D(e.peerSd), ad = abs(d);
      out.sdi = ratio(d, s);
      out.band = cmp(ad, mulInt(s, 2)) <= 0 ? "satisfactory" : cmp(ad, mulInt(s, 3)) >= 0 ? "unsatisfactory" : "questionable";
    }
    return out;
  }

  /* ---- file validation: a damaged file is refused, never opened as empty ------------------ */
  function validateState(g) {
    var errs = [];
    if (!g || typeof g !== "object") return ["the file is not a register object"];
    if (g.v !== 1) errs.push("unknown file version " + JSON.stringify(g.v));
    ["analytes", "controls", "log"].forEach(function (k) { if (!Array.isArray(g[k])) errs.push("missing list: " + k); });
    if (errs.length) return errs;
    if (typeof g.nextSeq !== "number") errs.push("missing nextSeq");
    var ok = function (t) { return parseNumber(t).ok; };
    g.analytes.forEach(function (a, i) { if (!a || typeof a.id !== "string" || !req(a.name) || !req(a.unit)) errs.push("analyte " + (i + 1) + " is incomplete"); });
    g.controls.forEach(function (c, i) { if (!c || typeof c.id !== "string" || !byId(g.analytes, c.analyteId)) errs.push("control " + (i + 1) + " refers to no analyte"); });
    var last = 0, runs = {};
    g.log.forEach(function (e, i) {
      var at = "log entry " + (i + 1) + ": ";
      if (!e || typeof e.seq !== "number" || e.seq <= last) { errs.push(at + "sequence number out of order"); return; }
      last = e.seq;
      if (typeof e.recordedAt !== "string") errs.push(at + "no recording time");
      if (e.kind === "target") {
        if (!byId(g.controls, e.controlId) || parseDate(e.from) === null || !ok(e.mean) || !ok(e.sd) || sign(D(e.sd)) <= 0) errs.push(at + "damaged target");
      } else if (e.kind === "run") {
        if (!byId(g.analytes, e.analyteId) || parseDate(e.runDate) === null || !Array.isArray(e.values) || !Array.isArray(e.expected) || !e.runId) { errs.push(at + "damaged run"); return; }
        e.values.forEach(function (v) {
          if (!v || !byId(g.controls, v.controlId) || !ok(v.value) || !ok(v.mean) || !ok(v.sd) || sign(D(v.sd)) <= 0) errs.push(at + "damaged run value");
        });
        runs[e.runId] = 1;
      } else if (e.kind === "withdraw" || e.kind === "action") {
        if (!runs[e.runId]) errs.push(at + e.kind + " refers to a run not earlier in the log");
      } else if (e.kind === "eqas") {
        if (!byId(g.analytes, e.analyteId) || !e.eqasId || !ok(e.result) || !ok(e.peerMean) || (e.peerSd && !ok(e.peerSd))) errs.push(at + "damaged EQAS result");
      } else errs.push(at + "unknown entry kind " + JSON.stringify(e.kind));
    });
    if (last >= g.nextSeq) errs.push("nextSeq is not after the last entry");
    return errs;
  }

  var api = {
    dec: dec, add: add, sub: sub, mulInt: mulInt, cmp: cmp, abs: abs, sign: sign, isZero: isZero,
    decToString: decToString, decToNumber: decToNumber, ratio: ratio,
    parseNumber: parseNumber, D: D, parseDate: parseDate, daysBetween: daysBetween, nameKey: nameKey,
    emptyState: emptyState, byId: byId, controlsOf: controlsOf, targetsFor: targetsFor, targetOn: targetOn,
    lastRunDate: lastRunDate, effectiveRuns: effectiveRuns, effectiveEqas: effectiveEqas, withdrawals: withdrawals,
    buildAnalyte: buildAnalyte, buildControl: buildControl, buildTarget: buildTarget, buildRun: buildRun,
    buildWithdraw: buildWithdraw, buildAction: buildAction, buildEqas: buildEqas, append: append, addAnalyte: addAnalyte, addControl: addControl, VERDICTS: VERDICTS,
    RULES: RULES, STATUS_TEXT: STATUS_TEXT, classify: classify, zText: zText, evaluate: evaluate,
    monthStats: monthStats, eqasEval: eqasEval, validateState: validateState
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.QC = api;
})(typeof window !== "undefined" ? window : globalThis);
