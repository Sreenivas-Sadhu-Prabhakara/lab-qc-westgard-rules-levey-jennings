# Lab QC: Westgard rules & Levey-Jennings charts

A free, offline, single-page tool for clinical laboratories' **internal quality control (IQC)**. Set each control lot's mean and SD, record the day's control values, and every run is judged by the **Westgard multirule** (1-3s, 2-2s, R-4s, 4-1s, 10x, with 1-2s as a warning). The tool draws **Levey-Jennings charts**, computes the **monthly mean, SD, CV and bias**, logs **EQAS / PT results** with % deviation and SDI, and prints a monthly **QC evidence file**. Part of **Open MSME**, open-source tools for micro and small businesses in India and the Philippines.

## What it does

- **Setup:** analytes (name + unit), control lots (level, lot number, expiry), and the mean and SD each lot is judged against, with their source. An optional peer or manufacturer *reference mean* is used only for bias.
- **Record a run:** one value per control level for one analyte, date and run number. Before you save, the page shows how it read each value and its SD distance. A blank level is recorded as *not run*.
- **Westgard evaluation**, over the analyte's whole history in run-date order:
  - 1-3s: one value beyond ±3SD.
  - 2-2s: two consecutive values beyond the same 2SD limit. This covers two levels in one run, or one level in two consecutive runs.
  - R-4s: within one run, one value beyond +2SD and another beyond −2SD. Never applied across runs.
  - 4-1s: four consecutive values beyond the same 1SD limit, on one level or across levels.
  - 10x: ten consecutive values on one side of the mean, on one level or across levels.
  - 1-2s is shown as a warning only.
- **Run status:** reject, incomplete (a level expected in the run was not recorded), accept with 1-2s warning, or accept.
- **Levey-Jennings charts** per lot per month, in SD units. A value beyond ±4SD is drawn as a labelled arrow. Each mark shows that value's own flag.
- **Monthly statistics** per lot and per target in force: n, mean, sample SD (n − 1), CV%, and bias% against the reference mean. Values from rejected runs are left out, and their number is shown.
- **EQAS / PT log:** your result, the peer or assigned value, an optional peer SD, % deviation and SDI, with the conventional ISO 13528 band. The provider's verdict is recorded separately.
- **Evidence file** (print / save as PDF): for one month and every analyte, it holds:
  - the lots and targets, with their sources;
  - the charts;
  - every run with its flags, recording time, late-recording note, corrections and corrective actions;
  - superseded and withdrawn versions;
  - the monthly statistics and the EQAS results.
- **Append-only log** of every target, run, correction, withdrawal, corrective action and EQAS result, plus JSON backup and restore.

## Who it's for

NABL-accredited and NABL-aspiring clinical laboratories in India, typically small labs that keep IQC in spreadsheets today.

## The named rules it implements

| Rule / source | What the tool takes from it | Source, date checked |
|---|---|---|
| Westgard multirule QC: 1-3s, 2-2s, R-4s, 4-1s, 10x, 1-2s warning | Rule definitions, wording "exceeds" taken as strictly beyond the limit; R-4s within-run only; 4-1s and 10x across runs and across materials; no 1-2s trigger step in computer use | https://www.westgard.com/mltirule.htm, read 29 Dec 2026 |
| ISO 15189:2022, Medical laboratories: requirements for quality and competence | Named only: IQC and EQA participation sit in its process requirements (clause 7). No sub-clause is quoted. | J Lab Physicians 2026 review, https://jlabphy.org/translating-global-standards-to-local-practice-comparing-international-organization-for-standardization-151892012-and-2022-with-implementation-insights-from-the-national-accreditation-board-for-test/ (published 25 Aug 2026), read 29 Dec 2026 |
| NABL 112, Specific criteria for accreditation of medical laboratories (and NABL 112B guidance) | Named only. A secondary source describes it as requiring two IQC levels daily (once per shift in 24×7 labs), Levey-Jennings charts with Westgard rules, mean/SD/CV% recalculated monthly, and EQA/PT for all applicable tests. **The issue number and clauses were not verified: check the current issue.** | Same review as above; NABL site https://nabl-india.org/ |
| ISO 13528:2022, cl. 9.4.2 | Conventional z-score bands for the SDI band: \|z\| ≤ 2 satisfactory, 2 < \|z\| < 3 questionable, \|z\| ≥ 3 unsatisfactory | Eurachem leaflet https://eurachem.org/images/stories/leaflets/pt/pt_perf_assmnt/PT_Understand_Evaluation_V1_EN.pdf, via search 29 Dec 2026 (the standard's own text was not read) |

The tool ships **no target value, no reference range and no example data**. Every mean and SD is the laboratory's own, with a source it must type in.

## Install and run

A static page: no build step, no dependencies, no network calls.

```sh
python3 -m http.server 8137
```

Open <http://localhost:8137/>. Tests (the engine in `assets/qc.js`):

```sh
node --test
```

## Scope and accuracy (what it does NOT do)

- **It does not make a laboratory compliant or accredited.** "Accept" means no Westgard rejection rule was broken against the laboratory's own mean and SD. It is not a statement of clinical acceptability.
- **The evidence file is this tool's own working layout.** Neither ISO 15189 nor NABL prescribes it. The layout lives in one place, `renderEvidence` in `assets/app.js`. Check it against your quality manual.
- **Exact decisions, float statistics.** Rule decisions and the ISO 13528 band are made in exact decimals, so a value exactly on a limit does not exceed it. Monthly SD, CV and bias use exact sums, with floating point only for the final division and square root. Figures are shown rounded to 2 decimals more than the SD for mean and SD, and to 2 decimals for CV, bias and SDI.
- **Targets apply forward only.** A new mean and SD must apply from a date after the lot's last recorded run, and each value keeps a copy of the mean and SD it was judged against. A revision therefore never re-judges a past run.
- **Each lot is its own series.** A 4-1s or 10x pattern that runs across a lot change is not joined up.
- **All five rejection rules are applied to every analyte.** Per-test rule selection, for example by sigma metric, is not built in.
- **Values from rejected runs still count in later rule windows** (conservative), but are left out of the monthly statistics.
- **Bias needs a reference mean.** Bias against the laboratory's own mean would read close to zero, so none is computed without one.
- **The SDI band is computed from the peer SD you enter.** Your EQAS provider may score with a different SD and different criteria; its verdict is the one that counts.
- **Append-only, not tamper-evident.** Entries cannot be edited or deleted from the page; corrections and withdrawals are new entries with reasons. Anyone with access to the browser profile could still alter the stored data, and the tool would not detect it.
- **Data stays on this device.** Everything is held in this browser's local storage, and there is no server, account or sync. Anyone who can use this browser profile on this computer can read the register, and so can anyone who holds a downloaded backup file. The register holds control values and EQAS results; do not type patient identifiers into it.
- **A damaged stored register is refused, not opened as empty.** The page offers to download the damaged data and to restore a backup.

MIT licensed.
