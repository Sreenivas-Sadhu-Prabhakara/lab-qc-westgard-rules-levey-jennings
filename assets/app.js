/* lab-qc-westgard-rules-levey-jennings: the UI layer. Every rule decision and every validation lives
 * in qc.js; this file moves values between the page and that engine, and keeps the register in this
 * browser's local storage. No network call is made from anywhere.
 */
(function () {
  "use strict";
  var Q = window.QC, KEY = "omsme-lab-qc-v1", SVGNS = "http://www.w3.org/2000/svg";
  var MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

  /* ---- small helpers ------------------------------------------------------------------ */
  function $(id) { return document.getElementById(id); }
  function el(tag, cls, text) {
    var n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }
  function svg(tag, attrs, text) {
    var n = document.createElementNS(SVGNS, tag);
    Object.keys(attrs || {}).forEach(function (k) { n.setAttribute(k, attrs[k]); });
    if (text !== undefined) n.textContent = String(text);
    return n;
  }
  function clear(n) { while (n.firstChild) n.removeChild(n.firstChild); return n; }
  function p2(n) { return String(n).padStart(2, "0"); }
  // Local time with offset; the first ten characters are the local date. Read at the moment of use.
  function stamp() {
    var d = new Date(), off = -d.getTimezoneOffset(), a = Math.abs(off);
    return d.getFullYear() + "-" + p2(d.getMonth() + 1) + "-" + p2(d.getDate()) + "T" + p2(d.getHours()) + ":" +
      p2(d.getMinutes()) + ":" + p2(d.getSeconds()) + (off >= 0 ? "+" : "-") + p2(Math.floor(a / 60)) + ":" + p2(a % 60);
  }
  function todayIso() { return stamp().slice(0, 10); }
  function shortStamp(s) { return String(s).slice(0, 16).replace("T", " "); }
  function monthLabel(m) { return MONTHS[+m.slice(5, 7) - 1] + " " + m.slice(0, 4); }
  function dp(text) { var t = String(text).split(".")[1]; return t ? t.length : 0; }
  function fix(x, d) { return x === null || x === undefined ? "—" : x.toFixed(d); }
  function signed(x, d) { return x === null || x === undefined ? "—" : (x > 0 ? "+" : "") + x.toFixed(d); }
  function showErrs(id, list) { var n = clear($(id)); (list || []).forEach(function (t) { n.appendChild(el("p", null, t)); }); }
  function option(sel, value, label) { var o = el("option", null, label); o.value = value; sel.appendChild(o); return o; }
  function fillSelect(sel, items, placeholder) {
    var keep = sel.value; clear(sel);
    if (!items.length) { option(sel, "", placeholder); return; }
    items.forEach(function (it) { option(sel, it[0], it[1]); });
    sel.value = items.some(function (it) { return it[0] === keep; }) ? keep : items[0][0];
  }
  function table(headers, rows, stack) {
    var wrap = el("div", "tablewrap"); wrap.tabIndex = 0;
    var t = el("table", "t" + (stack === false ? "" : " stack")), th = el("thead"), tr = el("tr");
    headers.forEach(function (h) { tr.appendChild(el("th", null, h)); });
    th.appendChild(tr); t.appendChild(th);
    var tb = el("tbody");
    rows.forEach(function (r) {
      var row = el("tr", r.cls || null);
      r.cells.forEach(function (c, i) {
        var td = el("td", c && c.num ? "num" : null);
        td.setAttribute("data-label", headers[i]);
        if (c && c.node) td.appendChild(c.node); else td.textContent = c && typeof c === "object" ? c.text : (c == null ? "" : c);
        row.appendChild(td);
      });
      tb.appendChild(row);
    });
    t.appendChild(tb); wrap.appendChild(t);
    return wrap;
  }
  function chip(status) { return el("span", "chip " + status, { reject: "REJECT", incomplete: "INCOMPLETE", warning: "1-2s warning", accept: "accept" }[status]); }

  /* ---- the register in local storage ------------------------------------------------ */
  var ST = null, LAST = null, BROKEN = null;
  function load() {
    var raw;
    try { raw = localStorage.getItem(KEY); } catch (e) { BROKEN = { raw: "", errors: ["this browser refuses local storage (" + e.name + ")"] }; return; }
    if (raw === null) { ST = Q.emptyState(); LAST = null; BROKEN = null; return; }
    var g;
    try { g = JSON.parse(raw); } catch (e) { BROKEN = { raw: raw, errors: ["the saved data is not readable (it may have been cut off)"] }; return; }
    var errs = Q.validateState(g);
    if (errs.length) { BROKEN = { raw: raw, errors: errs }; return; }
    ST = g; LAST = raw; BROKEN = null;
  }
  function fail(msg) { var b = $("savefail"); clear(b); b.appendChild(el("p", null, msg)); b.hidden = false; }
  // Memory changes only after the browser has accepted the write.
  function commit(next) {
    if (BROKEN) { fail("Not saved: the stored register could not be read. Resolve that first (see the message above)."); return false; }
    var cur;
    try { cur = localStorage.getItem(KEY); } catch (e) { cur = undefined; }
    if (cur !== LAST) {
      load(); renderAll();
      fail("Not saved: this register was changed in another window of this browser. This page has loaded the newer version; check it and enter your change again.");
      return false;
    }
    var txt = JSON.stringify(next);
    try { localStorage.setItem(KEY, txt); } catch (e) {
      fail("Not saved: this browser refused to store the register (" + e.name + "). Nothing was changed. Download a backup from the Log & backup tab.");
      return false;
    }
    ST = next; LAST = txt; $("savefail").hidden = true; renderAll();
    return true;
  }
  window.addEventListener("storage", function (e) { if (e.key === KEY) { load(); renderAll(); } });

  function download(name, text) {
    var a = el("a"); a.href = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    a.download = name; document.body.appendChild(a); a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 0);
  }

  function renderBroken() {
    var b = $("broken");
    if (!BROKEN) { b.hidden = true; return; }
    clear(b); b.hidden = false;
    b.appendChild(el("h2", null, "The register saved in this browser could not be opened"));
    b.appendChild(el("p", null, "Nothing has been changed or overwritten. Problems found: " + BROKEN.errors.slice(0, 5).join("; ") + (BROKEN.errors.length > 5 ? "; and " + (BROKEN.errors.length - 5) + " more" : "") + "."));
    b.appendChild(el("p", null, "Download the damaged data to keep it, then restore your last good backup from the Log & backup tab. Starting empty discards what is stored."));
    var row = el("div", "btnrow");
    var d = el("button", "btn ghost", "Download the damaged data"); d.type = "button";
    d.addEventListener("click", function () { download("lab-qc-damaged-" + todayIso() + ".json", BROKEN.raw); });
    var s = el("button", "btn ghost", "Start an empty register"); s.type = "button";
    s.addEventListener("click", function () {
      if (!confirm("Discard the stored register in this browser and start empty? Download the damaged data first if you may need it.")) return;
      try { localStorage.setItem(KEY, JSON.stringify(Q.emptyState())); } catch (e) { fail("Not saved: " + e.name); return; }
      load(); renderAll();
    });
    row.appendChild(d); row.appendChild(s); b.appendChild(row);
  }

  /* ---- derived lookups ---------------------------------------------------------------- */
  var EV = null;
  function ctlName(c) { return c.level + " · lot " + c.lot; }
  function analyteOf(id) { return Q.byId(ST.analytes, id); }
  function used(controlId) {
    return ST.log.some(function (e) { return e.controlId === controlId || (e.values && e.values.some(function (v) { return v.controlId === controlId; })); });
  }
  function months() {
    var set = {}; set[todayIso().slice(0, 7)] = 1;
    Q.effectiveRuns(ST).forEach(function (r) { set[r.entry.runDate.slice(0, 7)] = 1; });
    Q.effectiveEqas(ST).forEach(function (r) { set[r.entry.date.slice(0, 7)] = 1; });
    return Object.keys(set).sort().reverse().map(function (m) { return [m, monthLabel(m)]; });
  }
  function analyteItems() { return ST.analytes.map(function (a) { return [a.id, a.name + " (" + a.unit + ")"]; }); }
  function actionsFor(runId) { return ST.log.filter(function (e) { return e.kind === "action" && e.runId === runId; }); }
  function runLabel(e) { return e.runDate + " · run " + e.runNo; }
  function lateNote(e) {
    var n = Q.daysBetween(e.runDate, e.recordedAt.slice(0, 10));
    return n !== null && n > 1 ? "recorded " + n + " days after the run date" : "";
  }

  /* ---- tabs ------------------------------------------------------------------------- */
  var tabs = Array.prototype.slice.call(document.querySelectorAll("[role=tab]"));
  function openTab(name) {
    tabs.forEach(function (t) {
      var on = t.getAttribute("data-tab") === name;
      t.setAttribute("aria-selected", on ? "true" : "false");
      t.tabIndex = on ? 0 : -1;
      $(t.getAttribute("aria-controls")).hidden = !on;
    });
  }
  tabs.forEach(function (t, i) {
    t.addEventListener("click", function () { openTab(t.getAttribute("data-tab")); });
    t.addEventListener("keydown", function (e) {
      var k = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
      if (!k) return;
      var n = tabs[(i + k + tabs.length) % tabs.length]; n.focus(); openTab(n.getAttribute("data-tab"));
    });
  });

  /* ---- Setup ------------------------------------------------------------------------ */
  $("lab-name").addEventListener("change", function () {
    var s = JSON.parse(JSON.stringify(ST)); s.lab = this.value.trim(); commit(s);
  });
  $("an-add").addEventListener("click", function () {
    var r = Q.buildAnalyte(ST, { name: $("an-name").value, unit: $("an-unit").value });
    showErrs("an-err", r.errors);
    if (r.ok && commit(Q.addAnalyte(ST, r.analyte))) { $("an-name").value = ""; $("an-unit").value = ""; }
  });
  $("ct-add").addEventListener("click", function () {
    var r = Q.buildControl(ST, { analyteId: $("ct-an").value, level: $("ct-level").value, lot: $("ct-lot").value, expiry: $("ct-exp").value });
    showErrs("ct-err", r.errors);
    if (r.ok && commit(Q.addControl(ST, r.control))) { $("ct-level").value = ""; $("ct-lot").value = ""; $("ct-exp").value = ""; }
  });
  $("tg-add").addEventListener("click", function () {
    var r = Q.buildTarget(ST, { controlId: $("tg-ct").value, from: $("tg-from").value, mean: $("tg-mean").value, sd: $("tg-sd").value,
      source: $("tg-source").value, refMean: $("tg-ref").value, refSource: $("tg-refsrc").value }, stamp());
    showErrs("tg-err", r.errors);
    if (r.ok && commit(Q.append(ST, r.entry))) ["tg-from", "tg-mean", "tg-sd", "tg-source", "tg-ref", "tg-refsrc"].forEach(function (id) { $(id).value = ""; });
  });
  $("tg-ct").addEventListener("change", renderTargetPreview);

  function renderTargetPreview() {
    var n = clear($("tg-preview")), id = $("tg-ct").value;
    if (!id) return;
    var last = Q.lastRunDate(ST, id), ts = Q.targetsFor(ST, id);
    n.textContent = (ts.length ? "In force from " + ts[ts.length - 1].from + ": mean " + ts[ts.length - 1].mean + ", SD " + ts[ts.length - 1].sd + ". " : "No mean and SD set yet for this lot. ") +
      (last ? "Last recorded run: " + last + ", so a new mean and SD must apply from a later date." : "No runs recorded for this lot yet.");
  }

  function renderSetup() {
    $("lab-name").value = ST.lab || "";
    var aRows = ST.analytes.map(function (a) {
      var del = null;
      if (!ST.controls.some(function (c) { return c.analyteId === a.id; }) && !ST.log.some(function (e) { return e.analyteId === a.id; })) {
        del = el("button", "btn ghost small", "Remove"); del.type = "button";
        del.setAttribute("aria-label", "Remove analyte " + a.name);
        del.addEventListener("click", function () {
          var s = JSON.parse(JSON.stringify(ST)); s.analytes = s.analytes.filter(function (x) { return x.id !== a.id; }); commit(s);
        });
      }
      return { cells: [a.name, a.unit, String(Q.controlsOf(ST, a.id).length), del ? { node: del } : "in use"] };
    });
    var al = clear($("an-list"));
    al.appendChild(aRows.length ? table(["Analyte", "Unit", "Control lots", ""], aRows) : el("p", "empty", "No analytes yet."));

    fillSelect($("ct-an"), analyteItems(), "add an analyte first");
    var cRows = ST.controls.map(function (c) {
      var box = el("input"); box.type = "checkbox"; box.checked = !!c.active;
      box.setAttribute("aria-label", "Expected in each run: " + analyteOf(c.analyteId).name + " " + ctlName(c));
      box.addEventListener("change", function () {
        var s = JSON.parse(JSON.stringify(ST)); Q.byId(s.controls, c.id).active = box.checked; commit(s);
      });
      var del = "in use";
      if (!used(c.id)) {
        del = el("button", "btn ghost small", "Remove"); del.type = "button";
        del.setAttribute("aria-label", "Remove " + ctlName(c));
        del.addEventListener("click", function () {
          var s = JSON.parse(JSON.stringify(ST)); s.controls = s.controls.filter(function (x) { return x.id !== c.id; }); commit(s);
        });
        del = { node: del };
      }
      return { cells: [analyteOf(c.analyteId).name, c.level, c.lot, c.expiry || "—", { node: box }, del] };
    });
    var cl = clear($("ct-list"));
    cl.appendChild(cRows.length ? table(["Analyte", "Level", "Lot", "Expiry", "Expected in each run", ""], cRows) : el("p", "empty", "No control lots yet."));

    fillSelect($("tg-ct"), ST.controls.map(function (c) { return [c.id, analyteOf(c.analyteId).name + " · " + ctlName(c)]; }), "add a control lot first");
    var tRows = [];
    ST.controls.forEach(function (c) {
      Q.targetsFor(ST, c.id).forEach(function (t) {
        tRows.push({ cells: [analyteOf(c.analyteId).name + " · " + ctlName(c), t.from, { text: t.mean, num: 1 }, { text: t.sd, num: 1 }, t.source,
          t.refMean ? t.refMean + " (" + t.refSource + ")" : "none: no bias computed", shortStamp(t.recordedAt)] });
      });
    });
    var tl = clear($("tg-list"));
    tl.appendChild(tRows.length ? table(["Control lot", "Applies from", "Mean", "SD", "Source", "Reference mean", "Recorded"], tRows) : el("p", "empty", "No means and SDs set yet."));
    renderTargetPreview();
  }

  /* ---- Record a run ----------------------------------------------------------------- */
  var DRAFT = {}, CORR = null;
  $("rn-an").addEventListener("change", function () { DRAFT = {}; renderRecord(); }); // values belong to one analyte
  $("rn-date").addEventListener("change", renderRecord);
  $("rn-today").addEventListener("click", function () { $("rn-date").value = todayIso(); renderRecord(); });
  $("rn-cancel").addEventListener("click", function () { CORR = null; DRAFT = {}; $("rn-reason").value = ""; renderRecord(); });
  $("rn-save").addEventListener("click", function () {
    var form = { runId: CORR, analyteId: $("rn-an").value, runDate: $("rn-date").value, runNo: $("rn-no").value, values: DRAFT, reason: $("rn-reason").value };
    var r = Q.buildRun(ST, form, stamp());
    showErrs("rn-err", r.errors);
    if (!r.ok) return;
    var next = Q.append(ST, r.entry), runId = next.log[next.log.length - 1].runId;
    if (!commit(next)) return;
    CORR = null; DRAFT = {}; $("rn-reason").value = "";
    renderRecord();
    renderRunResult(runId);
  });

  function startCorrection(runId) {
    var j = EV.runs[runId]; if (!j) return;
    CORR = runId; DRAFT = {};
    j.entry.values.forEach(function (v) { DRAFT[v.controlId] = v.value; });
    $("rn-an").value = j.entry.analyteId; $("rn-date").value = j.entry.runDate; $("rn-no").value = String(j.entry.runNo);
    clear($("rn-result")); showErrs("rn-err", []);
    renderRecord(); openTab("record"); $("rn-reason").focus();
  }

  function renderRecord() {
    fillSelect($("rn-an"), analyteItems(), "add an analyte in Setup first");
    $("rn-an").disabled = !!CORR;
    $("rec-title").textContent = CORR ? "Correct a recorded run" : "Record a control run";
    $("rn-reason-wrap").hidden = !CORR; $("rn-cancel").hidden = !CORR;
    var cn = $("rec-correcting");
    cn.hidden = !CORR;
    if (CORR && EV.runs[CORR]) cn.textContent = "Correcting " + analyteOf(EV.runs[CORR].entry.analyteId).name + ", " + runLabel(EV.runs[CORR].entry) + ". The version being replaced stays in the log and on the evidence file, marked as superseded.";
    var box = clear($("rn-values")), aid = $("rn-an").value, date = $("rn-date").value;
    var ctl = aid ? Q.controlsOf(ST, aid) : [];
    if (!ctl.length) { box.appendChild(el("p", "empty", aid ? "This analyte has no control lots yet. Add them in Setup." : "Add an analyte and its control lots in Setup first.")); return; }
    ctl.forEach(function (c) {
      var row = el("div", "valrow"), id = "rv-" + c.id;
      var lab = el("label", null, ctlName(c) + (c.active ? "" : " (not expected in each run)")); lab.htmlFor = id;
      var t = date && Q.parseDate(date) !== null ? Q.targetOn(ST, c.id, date) : null;
      var meta = el("p", "meta" + (date && !t ? " bad" : ""), !date ? "Set the run date to see the mean and SD in force." :
        t ? "Judged against mean " + t.mean + ", SD " + t.sd + " (" + t.source + "), in force from " + t.from + "." :
        "No mean and SD in force on " + date + ". Set one in Setup before recording this lot.");
      var inp = el("input"); inp.id = id; inp.type = "text"; inp.inputMode = "decimal"; inp.autocomplete = "off";
      inp.value = DRAFT[c.id] || ""; inp.placeholder = "blank = not run";
      var read = el("p", "read"); read.setAttribute("aria-live", "polite");
      function show() {
        var txt = inp.value.trim(); DRAFT[c.id] = inp.value; clear(read); read.className = "read";
        if (!txt) { read.textContent = "not run"; return; }
        var p = Q.parseNumber(txt);
        if (!p.ok) { read.className = "read bad"; read.textContent = p.error; return; }
        read.textContent = "read as " + p.text + " " + analyteOf(aid).unit + (t ? " → " + Q.zText(Q.classify(p.text, t.mean, t.sd).z) : "");
      }
      inp.addEventListener("input", show); show();
      var w = el("div", "inp"); w.appendChild(inp);
      row.appendChild(lab); row.appendChild(meta); row.appendChild(w); row.appendChild(read);
      box.appendChild(row);
    });
  }

  function violationList(j) {
    var ul = el("ul", "viol");
    j.violations.forEach(function (v) {
      ul.appendChild(el("li", null, v.rule + " (" + v.scope + "): " + v.controls.map(function (id) { return ctlName(Q.byId(ST.controls, id)); }).join(" + ") + ". " + v.detail + "."));
    });
    if (j.missing.length) ul.appendChild(el("li", null, "Not recorded: " + j.missing.map(function (id) { return ctlName(Q.byId(ST.controls, id)); }).join(", ") + ". Rules were applied to the levels present only."));
    if (!j.violations.length && j.warnings.length) ul.appendChild(el("li", null, "1-2s warning on " + j.warnings.map(function (id) { return ctlName(Q.byId(ST.controls, id)); }).join(", ") + ": inspect the chart."));
    return ul;
  }
  function renderRunResult(runId) {
    var j = EV.runs[runId], out = clear($("rn-result"));
    if (!j) return;
    var box = el("div", "result-primary " + j.status);
    box.appendChild(el("div", "k", "Saved: " + analyteOf(j.entry.analyteId).name + ", " + runLabel(j.entry)));
    box.appendChild(el("div", "v small", Q.STATUS_TEXT[j.status]));
    box.appendChild(el("div", "sub", j.obs.map(function (o) { return ctlName(Q.byId(ST.controls, o.controlId)) + " " + o.value + " (" + Q.zText(o.cls.z) + ")"; }).join(" · ")));
    box.appendChild(violationList(j));
    box.appendChild(el("p", "src", "Rules checked: 1-3s, 2-2s, R-4s, 4-1s, 10x (Westgard QC definitions), plus the 1-2s warning, over this analyte's whole history in run-date order."));
    out.appendChild(box);
  }

  /* ---- Levey-Jennings chart --------------------------------------------------------- */
  function ljChart(c, points, month) {
    var a = analyteOf(c.analyteId), W = 400, H = 230, L = 50, R = 10, T = 10, B = 30, n = points.length;
    var y = function (z) { return T + (4 - z) / 8 * (H - T - B); };
    var x = function (i) { return L + (i + 0.5) * (W - L - R) / n; };
    var rej = points.filter(function (p) { return p.status === "reject"; }).length;
    var s = svg("svg", { viewBox: "0 0 " + W + " " + H, "class": "ljsvg", role: "img",
      "aria-label": "Levey-Jennings chart, " + a.name + " " + ctlName(c) + ", " + monthLabel(month) + ": " + n + " values, " + rej + " part of a broken rejection rule. The values are listed in the run table." });
    [[3, "s3", "+3SD"], [2, "s2", "+2SD"], [1, "s1", "+1SD"], [0, "mean", "mean"], [-1, "s1", "−1SD"], [-2, "s2", "−2SD"], [-3, "s3", "−3SD"]].forEach(function (k) {
      s.appendChild(svg("line", { x1: L, x2: W - R, y1: y(k[0]), y2: y(k[0]), "class": "ln " + k[1] }));
      s.appendChild(svg("text", { x: L - 4, y: y(k[0]) + 4.5, "text-anchor": "end" }, k[2]));
    });
    var pts = points.map(function (p, i) { return [x(i), y(Math.max(-4, Math.min(4, p.z)))]; });
    if (n > 1) s.appendChild(svg("polyline", { points: pts.map(function (q) { return q[0].toFixed(1) + "," + q[1].toFixed(1); }).join(" "), "class": "path" }));
    var every = Math.ceil(n / 16);
    points.forEach(function (p, i) {
      var cx = pts[i][0], cy = pts[i][1], off = Math.abs(p.z) > 4, cls = "pt " + p.status, sh;
      if (off) { var d = p.z > 0 ? -1 : 1; sh = svg("polygon", { points: [cx - 6, cy - 6 * d, cx + 6, cy - 6 * d, cx, cy + 3 * d].join(" "), "class": cls }); }
      else if (p.status === "reject") sh = svg("rect", { x: cx - 4.5, y: cy - 4.5, width: 9, height: 9, "class": cls });
      else if (p.status === "warning") sh = svg("polygon", { points: [cx, cy - 6, cx + 5.5, cy + 4, cx - 5.5, cy + 4].join(" "), "class": cls });
      else sh = svg("circle", { cx: cx, cy: cy, r: 4.5, "class": cls });
      sh.appendChild(svg("title", {}, p.label + ": " + p.value + " " + a.unit + ", " + Q.zText(p.z) + ", this value: " + p.status + ", run: " + p.runStatus));
      s.appendChild(sh);
      if (off) s.appendChild(svg("text", { x: cx, y: p.z > 0 ? cy + 16 : cy - 9, "text-anchor": "middle", "class": "off" }, Q.zText(p.z)));
      if (i % every === 0) s.appendChild(svg("text", { x: cx, y: H - 10, "text-anchor": "middle" }, p.label.slice(8, 10)));
    });
    var box = el("div", "lj");
    box.appendChild(el("h3", null, a.name + " · " + ctlName(c)));
    var tg = {}; points.forEach(function (p) { tg[p.mean + "|" + p.sd] = 1; });
    box.appendChild(el("p", "legend", "Mean and SD used: " + Object.keys(tg).map(function (k) { return "mean " + k.split("|")[0] + ", SD " + k.split("|")[1]; }).join("; then ") +
      " (" + a.unit + "). Each mark is that value's own flag: square = part of a broken rejection rule · triangle = beyond 2SD · hollow = in an incomplete run · circle = none · arrow = beyond ±4SD. X axis: day of month."));
    box.appendChild(s);
    return box;
  }
  function seriesInMonth(c, month) {
    return (EV.series[c.id] || []).filter(function (p) { return p.runDate.slice(0, 7) === month; }).map(function (p) {
      var j = EV.runs[p.runId];
      // The mark is this value's own flag, not its run's: a level at +0.2SD in a rejected run is not drawn as a reject.
      var mine = j.violations.some(function (v) { return v.controls.indexOf(c.id) >= 0; }) ? "reject" : p.cls.b2 ? "warning" : j.status === "incomplete" ? "incomplete" : "accept";
      return { z: p.cls.z, value: p.value, mean: p.mean, sd: p.sd, label: p.runDate + " run " + p.runNo, status: mine, runStatus: j.status };
    });
  }
  function chartsFor(aid, month, holder) {
    Q.controlsOf(ST, aid).forEach(function (c) {
      var pts = seriesInMonth(c, month);
      if (pts.length) holder.appendChild(ljChart(c, pts, month));
      else if (c.active) holder.appendChild(el("p", "flag", ctlName(c) + ": no values recorded in " + monthLabel(month) + "."));
    });
  }
  function runsIn(aid, month) {
    return (EV.order[aid] || []).map(function (id) { return EV.runs[id]; }).filter(function (j) { return j.entry.runDate.slice(0, 7) === month; });
  }
  function runRows(aid, month, withButtons) {
    var ctl = Q.controlsOf(ST, aid);
    return runsIn(aid, month).map(function (j) {
      var cells = [runLabel(j.entry)];
      ctl.forEach(function (c) {
        var o = j.obs.filter(function (x) { return x.controlId === c.id; })[0];
        cells.push({ text: o ? o.value + " " + analyteOf(aid).unit + " (" + Q.zText(o.cls.z) + ")" : (j.entry.expected.indexOf(c.id) >= 0 ? "NOT RUN" : "—"), num: 1 });
      });
      var st = el("div"); st.appendChild(chip(j.status)); st.appendChild(violationList(j));
      cells.push({ node: st });
      var rec = el("div");
      rec.appendChild(el("div", null, shortStamp(j.entry.recordedAt)));
      var late = lateNote(j.entry); if (late) rec.appendChild(el("div", "flag", late));
      if (j.versions.length > 1) rec.appendChild(el("div", null, "corrected " + (j.versions.length - 1) + "×: " + j.entry.reason));
      cells.push({ node: rec });
      var act = el("div");
      actionsFor(j.runId).forEach(function (e) { act.appendChild(el("div", null, shortStamp(e.recordedAt) + ": " + e.text)); });
      if (j.status === "reject" && !actionsFor(j.runId).length) act.appendChild(el("div", "flag", "no corrective action recorded"));
      if (withButtons) act.appendChild(runButtons(j));
      cells.push({ node: act });
      return { cells: cells };
    });
  }
  function runButtons(j) {
    var wrap = el("div"), row = el("div", "btnrow");
    var form = el("div"); form.hidden = true;
    var inpId = "act-" + j.runId, lab = el("label"), inp = el("input"), go = el("button", "btn primary small"), err = el("div", "errs");
    inp.id = inpId; inp.type = "text"; lab.htmlFor = inpId; go.type = "button";
    form.appendChild(lab); var w = el("div", "inp"); w.appendChild(inp); form.appendChild(w); form.appendChild(go); form.appendChild(err);
    var mode = null;
    function open(m) {
      mode = m; form.hidden = false; showErrs(err.id = "err-" + j.runId, []);
      lab.textContent = m === "action" ? "Corrective action taken" : "Reason for withdrawing this run (it stays in the log)";
      go.textContent = m === "action" ? "Save corrective action" : "Withdraw run"; inp.value = ""; inp.focus();
    }
    [["Correct values", function () { startCorrection(j.runId); }], ["Add corrective action", function () { open("action"); }], ["Withdraw", function () { open("withdraw"); }]].forEach(function (b) {
      var btn = el("button", "btn ghost small", b[0]); btn.type = "button";
      btn.setAttribute("aria-label", b[0] + ": " + runLabel(j.entry)); btn.addEventListener("click", b[1]); row.appendChild(btn);
    });
    go.addEventListener("click", function () {
      var r = mode === "action" ? Q.buildAction(ST, { runId: j.runId, text: inp.value }, stamp()) : Q.buildWithdraw(ST, { runId: j.runId, reason: inp.value }, stamp());
      showErrs(err.id, r.errors);
      if (r.ok) commit(Q.append(ST, r.entry));
    });
    wrap.appendChild(row); wrap.appendChild(form);
    return wrap;
  }
  function runTable(aid, month, withButtons) {
    var heads = ["Run"].concat(Q.controlsOf(ST, aid).map(ctlName)).concat(["Status and rules", "Recorded", "Corrective action"]);
    var rows = runRows(aid, month, withButtons);
    return rows.length ? table(heads, rows) : el("p", "empty", "No runs recorded for " + analyteOf(aid).name + " in " + monthLabel(month) + ".");
  }

  ["ch-an", "ch-month"].forEach(function (id) { $(id).addEventListener("change", renderCharts); });
  function renderCharts() {
    fillSelect($("ch-an"), analyteItems(), "add an analyte in Setup first");
    fillSelect($("ch-month"), months(), "");
    var out = clear($("ch-out")), aid = $("ch-an").value, m = $("ch-month").value;
    if (!aid) { out.appendChild(el("p", "empty", "Nothing to chart yet.")); return; }
    chartsFor(aid, m, out);
    out.appendChild(el("h3", null, "Runs in " + monthLabel(m)));
    out.appendChild(runTable(aid, m, true));
    var wd = Q.withdrawals(ST).filter(function (w) {
      return ST.log.some(function (e) { return e.kind === "run" && e.runId === w.runId && e.analyteId === aid && e.runDate.slice(0, 7) === m; });
    });
    wd.forEach(function (w) {
      var e = ST.log.filter(function (x) { return x.kind === "run" && x.runId === w.runId; }).pop();
      out.appendChild(el("p", "src", "Withdrawn " + shortStamp(w.recordedAt) + ": " + runLabel(e) + ". Reason: " + w.reason));
    });
  }

  /* ---- Monthly statistics ----------------------------------------------------------- */
  function statsTable(month, aid) {
    var rows = Q.monthStats(ST, EV, month).filter(function (r) { return !aid || Q.byId(ST.controls, r.controlId).analyteId === aid; }).map(function (r) {
      var c = Q.byId(ST.controls, r.controlId), a = analyteOf(c.analyteId), d = Math.min(6, dp(r.targetSd) + 2);
      return { cells: [a.name + " · " + ctlName(c), "mean " + r.targetMean + ", SD " + r.targetSd + " " + a.unit, { text: String(r.n), num: 1 }, { text: String(r.excluded), num: 1 },
        { text: fix(r.mean, d) + (r.mean === null ? "" : " " + a.unit), num: 1 }, { text: fix(r.sd, d) + (r.sd === null ? "" : " " + a.unit), num: 1 }, { text: r.cv === null ? "—" : r.cv.toFixed(2) + "%", num: 1 },
        { text: r.bias === null ? "—" : signed(r.bias, 2) + "% vs " + r.refMean, num: 1 }, r.notes.join("; ")] };
    });
    return rows.length ? table(["Control lot", "Target in force", "n used", "Rejected-run values left out", "Mean", "SD", "CV", "Bias", "Notes"], rows) :
      el("p", "empty", "No control values recorded in " + monthLabel(month) + ".");
  }
  $("st-month").addEventListener("change", renderStats);
  function renderStats() {
    fillSelect($("st-month"), months(), "");
    var out = clear($("st-out")), m = $("st-month").value;
    out.appendChild(statsTable(m));
  }

  /* ---- EQAS / PT -------------------------------------------------------------------- */
  var EQC = null, EQF = ["eq-scheme", "eq-sample", "eq-date", "eq-result", "eq-pm", "eq-psd", "eq-reason"];
  $("eq-save").addEventListener("click", function () {
    var r = Q.buildEqas(ST, { eqasId: EQC, analyteId: $("eq-an").value, scheme: $("eq-scheme").value, sample: $("eq-sample").value, date: $("eq-date").value,
      result: $("eq-result").value, peerMean: $("eq-pm").value, peerSd: $("eq-psd").value, verdict: $("eq-verdict").value, reason: $("eq-reason").value }, stamp());
    showErrs("eq-err", r.errors);
    if (r.ok && commit(Q.append(ST, r.entry))) { EQC = null; EQF.forEach(function (id) { $(id).value = ""; }); $("eq-verdict").value = ""; renderEqas(); }
  });
  $("eq-cancel").addEventListener("click", function () { EQC = null; EQF.forEach(function (id) { $(id).value = ""; }); renderEqas(); });
  function eqasRows(list, withButtons) {
    return list.map(function (r) {
      var e = r.entry, v = Q.eqasEval(e), a = analyteOf(e.analyteId);
      var rec = el("div"); rec.appendChild(el("div", null, shortStamp(e.recordedAt)));
      if (r.versions.length > 1) rec.appendChild(el("div", null, "corrected " + (r.versions.length - 1) + "×: " + e.reason));
      if (withButtons) {
        var b = el("button", "btn ghost small", "Correct"); b.type = "button"; b.setAttribute("aria-label", "Correct EQAS " + e.scheme + " " + e.sample);
        b.addEventListener("click", function () {
          EQC = r.id; $("eq-an").value = e.analyteId; $("eq-scheme").value = e.scheme; $("eq-sample").value = e.sample; $("eq-date").value = e.date;
          $("eq-result").value = e.result; $("eq-pm").value = e.peerMean; $("eq-psd").value = e.peerSd; $("eq-verdict").value = e.verdict; renderEqas(); $("eq-reason").focus();
        });
        rec.appendChild(b);
      }
      return { cells: [e.date, a.name, e.scheme + " · " + e.sample, { text: e.result + " " + a.unit, num: 1 }, { text: e.peerMean + (e.peerSd ? " ± " + e.peerSd : "") + " " + a.unit, num: 1 },
        { text: v.dev === null ? "—" : signed(v.dev, 2) + "%", num: 1 }, { text: v.sdi === null ? "no peer SD" : signed(v.sdi, 2), num: 1 },
        v.band || "—", e.verdict || "not yet received", { node: rec }] };
    });
  }
  var EQH = ["Date tested", "Analyte", "Scheme · sample", "Your result", "Peer value ± SD", "Deviation", "SDI", "ISO 13528 band", "Provider's verdict", "Recorded"];
  function renderEqas() {
    fillSelect($("eq-an"), analyteItems(), "add an analyte in Setup first");
    $("eq-an").disabled = !!EQC; $("eq-reason-wrap").hidden = !EQC; $("eq-cancel").hidden = !EQC;
    $("eq-correcting").hidden = !EQC;
    $("eq-correcting").textContent = EQC ? "Correcting an EQAS result. The earlier version stays in the log." : "";
    var list = Q.effectiveEqas(ST).sort(function (x, y) { return x.entry.date < y.entry.date ? 1 : x.entry.date > y.entry.date ? -1 : 0; });
    var out = clear($("eq-list"));
    out.appendChild(list.length ? table(EQH, eqasRows(list, true)) : el("p", "empty", "No EQAS / PT results logged yet."));
  }

  /* ---- Evidence file ---------------------------------------------------------------- */
  $("ev-month").addEventListener("change", renderEvidence);
  $("ev-print").addEventListener("click", function () { renderEvidence(); window.print(); });
  function renderEvidence() {
    fillSelect($("ev-month"), months(), "");
    var m = $("ev-month").value, out = clear($("ev-out"));
    out.appendChild(el("h3", null, "Internal QC and EQAS record · " + monthLabel(m)));
    out.appendChild(el("p", "src", (ST.lab || "Laboratory name not set (Setup tab)") + " · generated " + shortStamp(stamp()) + " from the register in this browser."));
    out.appendChild(el("div", "stamp", "Working layout of the Open MSME Lab QC tool. It is not a form prescribed by ISO 15189 or NABL; check it against your quality manual. Means and SDs are the laboratory's own, with the sources it entered. \"Accept\" means no Westgard rejection rule was broken; it is not a statement of clinical acceptability or of compliance."));
    var rules = el("ul", "viol");
    Object.keys(Q.RULES).forEach(function (k) { rules.appendChild(el("li", null, k + ": " + Q.RULES[k] + ".")); });
    var rs = el("div", "repsec"); rs.appendChild(el("h4", null, "Rules applied (Westgard QC definitions)")); rs.appendChild(rules); out.appendChild(rs);
    var any = false;
    ST.analytes.forEach(function (a) {
      var runs = runsIn(a.id, m), eq = Q.effectiveEqas(ST).filter(function (r) { return r.entry.analyteId === a.id && r.entry.date.slice(0, 7) === m; });
      if (!runs.length && !eq.length && !Q.controlsOf(ST, a.id).some(function (c) { return c.active; })) return;
      any = true;
      var sec = el("div", "repsec");
      sec.appendChild(el("h3", null, a.name + " (" + a.unit + ")"));
      var n = { reject: 0, incomplete: 0, warning: 0, accept: 0 }; runs.forEach(function (j) { n[j.status]++; });
      var noAct = runs.filter(function (j) { return j.status === "reject" && !actionsFor(j.runId).length; }).length;
      sec.appendChild(el("p", null, runs.length + " runs: " + n.accept + " accept, " + n.warning + " with 1-2s warning, " + n.incomplete + " incomplete, " + n.reject + " rejected."));
      if (noAct) sec.appendChild(el("p", "flag", noAct + " rejected run(s) have no corrective action recorded."));
      sec.appendChild(el("h4", null, "Control lots and targets"));
      var tr = [];
      Q.controlsOf(ST, a.id).forEach(function (c) {
        Q.targetsFor(ST, c.id).forEach(function (t) {
          tr.push({ cells: [ctlName(c), c.expiry || "—", t.from, "mean " + t.mean + ", SD " + t.sd, t.source, t.refMean ? t.refMean + " (" + t.refSource + ")" : "none"] });
        });
      });
      sec.appendChild(tr.length ? table(["Control lot", "Lot expiry", "Applies from", "Target", "Source", "Reference mean for bias"], tr) : el("p", "flag", "No mean and SD set for any lot."));
      sec.appendChild(el("h4", null, "Levey-Jennings charts"));
      chartsFor(a.id, m, sec);
      sec.appendChild(el("h4", null, "Runs"));
      sec.appendChild(runTable(a.id, m, false));
      var sup = [];
      runs.forEach(function (j) {
        if (j.versions.length < 2) return;
        ST.log.filter(function (e) { return e.kind === "run" && e.runId === j.runId && e.seq !== j.entry.seq; }).forEach(function (e) {
          sup.push({ cls: "superseded", cells: [runLabel(e), e.values.map(function (v) { return ctlName(Q.byId(ST.controls, v.controlId)) + " " + v.value; }).join(" · "), shortStamp(e.recordedAt), "superseded"] });
        });
      });
      Q.withdrawals(ST).forEach(function (w) {
        var e = ST.log.filter(function (x) { return x.kind === "run" && x.runId === w.runId; }).pop();
        if (e && e.analyteId === a.id && e.runDate.slice(0, 7) === m) sup.push({ cls: "superseded", cells: [runLabel(e), e.values.map(function (v) { return ctlName(Q.byId(ST.controls, v.controlId)) + " " + v.value; }).join(" · "), shortStamp(w.recordedAt), "withdrawn: " + w.reason] });
      });
      if (sup.length) { sec.appendChild(el("h4", null, "Superseded and withdrawn versions")); sec.appendChild(table(["Run", "Values", "Recorded", "Status"], sup)); }
      sec.appendChild(el("h4", null, "Monthly statistics"));
      sec.appendChild(statsTable(m, a.id));
      sec.appendChild(el("h4", null, "EQAS / PT results tested this month"));
      sec.appendChild(eq.length ? table(EQH, eqasRows(eq, false)) : el("p", "empty", "None logged for this month."));
      out.appendChild(sec);
    });
    if (!any) out.appendChild(el("p", "empty", "Nothing recorded for " + monthLabel(m) + "."));
  }

  /* ---- Log and backup --------------------------------------------------------------- */
  function summary(e) {
    var c = e.controlId ? Q.byId(ST.controls, e.controlId) : null;
    if (e.kind === "target") return "Target for " + analyteOf(c.analyteId).name + " " + ctlName(c) + " from " + e.from + ": mean " + e.mean + ", SD " + e.sd + " (" + e.source + ")" + (e.refMean ? "; reference mean " + e.refMean : "");
    if (e.kind === "run") return (e.reason ? "CORRECTION (" + e.reason + ") " : "") + analyteOf(e.analyteId).name + " " + runLabel(e) + ": " +
      e.values.map(function (v) { return ctlName(Q.byId(ST.controls, v.controlId)) + " " + v.value; }).join(" · ");
    var r = ST.log.filter(function (x) { return x.kind === "run" && x.runId === e.runId; }).pop();
    if (e.kind === "withdraw") return "WITHDRAWN " + (r ? analyteOf(r.analyteId).name + " " + runLabel(r) : e.runId) + ": " + e.reason;
    if (e.kind === "action") return "Corrective action, " + (r ? analyteOf(r.analyteId).name + " " + runLabel(r) : e.runId) + ": " + e.text;
    if (e.kind === "eqas") return (e.reason ? "CORRECTION (" + e.reason + ") " : "") + "EQAS " + analyteOf(e.analyteId).name + ", " + e.scheme + " " + e.sample + " tested " + e.date + ": " + e.result + " vs " + e.peerMean;
    return e.kind;
  }
  function renderLog() {
    var out = clear($("lg-out"));
    var rows = ST.log.slice().reverse().map(function (e) { return { cells: [{ text: String(e.seq), num: 1 }, shortStamp(e.recordedAt), e.kind, summary(e)] }; });
    out.appendChild(rows.length ? table(["#", "Recorded", "Kind", "Entry"], rows) : el("p", "empty", "The log is empty."));
  }
  $("lg-export").addEventListener("click", function () {
    if (BROKEN) return;
    download("lab-qc-backup-" + todayIso() + ".json", JSON.stringify(ST, null, 1));
    $("lg-note").textContent = "Backup downloaded. It holds the whole register; keep it somewhere only your laboratory can read.";
  });
  $("lg-import").addEventListener("click", function () { $("lg-file").click(); });
  $("lg-file").addEventListener("change", function () {
    var f = this.files && this.files[0]; this.value = "";
    if (!f) return;
    f.text().then(function (txt) {
      var g;
      try { g = JSON.parse(txt); } catch (e) { $("lg-note").textContent = "Not restored: " + f.name + " is not readable JSON. Nothing was changed."; return; }
      var errs = Q.validateState(g);
      if (errs.length) { $("lg-note").textContent = "Not restored: " + f.name + " is damaged (" + errs.slice(0, 3).join("; ") + "). Nothing was changed."; return; }
      if (!confirm("Replace the register in this browser with " + f.name + " (" + g.log.length + " log entries)? What is stored now will be overwritten. Download a backup first if you need it.")) return;
      if (BROKEN) { try { localStorage.setItem(KEY, txt); } catch (e) { fail("Not restored: " + e.name); return; } load(); renderAll(); }
      else if (!commit(g)) return;
      $("lg-note").textContent = "Restored " + f.name + ".";
    }, function () { $("lg-note").textContent = "Not restored: the file could not be read."; });
  });

  /* ---- everything ------------------------------------------------------------------- */
  function renderAll() {
    renderBroken();
    var lock = !!BROKEN;
    Array.prototype.forEach.call(document.querySelectorAll(".panel button.btn.primary, #lg-export"), function (b) { b.disabled = lock; });
    if (lock) return;
    EV = Q.evaluate(ST);
    renderSetup(); renderRecord(); renderCharts(); renderStats(); renderEqas(); renderEvidence(); renderLog();
  }
  load();
  renderAll();
})();
