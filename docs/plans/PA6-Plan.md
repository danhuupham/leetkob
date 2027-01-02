# PA#6 Defense & Oral Playbook — Final Demo and Individual Oral

**Milestone Weight:** **15% of course mark**
**Team Mark (100 pts):** **Final Build (`60` pts: `F1`–`F11`)** + **Team's LLM Workflow (`40` pts: `W1`–`W4`)**, subject to honesty adjustment (`claimed − earned`).
**Individual Mark:** `min(100, team_mark × min(1.2, n × c / 100, oral_level_cap))`, where `n` = team size, `c` = declared share `%` in `SELF_ASSESSMENT_REPORT.pdf` (within `±5` pts of `100/n` counts as equal), and `oral_level_cap` is `A=1.2`, `B=1.0`, `C=0.75`, `D=0.5`, `E=0`.

**Key Deadlines (Updated Dec 14, 2026):**
- **`PA#5` Freeze Window:** Keep deployment on commit tagged `pa5` through **Wednesday, December 30, 2026, 22:00**; after Dec 30, improvements may be deployed until your `PA#6` slot.
- **`SELF_ASSESSMENT_REPORT.pdf` Commit & Classroom Link:** **Tuesday, January 5, 2027, 22:00** (commit PDF to repository root + post commit link on PA#6 Assignment) AND **one member only** submits `PA#6 — Self-assessment form (one per team)`.
- **Live Demo & Oral Slot:** **Thursday, January 7, 2027, from 08:00**, **online on Google Meet** (check Classroom examiner sheet for Meet link and expected time; join `>=15` minutes early).
**Rubric & Template Reference:** [`PA6-rubric.md`](../reference/rubrics/PA6-rubric.md) · [`PA6-SELF_ASSESSMENT_REPORT-template-cq2023-3.md`](../reference/rubrics/PA6-SELF_ASSESSMENT_REPORT-template-cq2023-3.md)

> **UPDATED `PA#6` RULES (DEC 14, 2026):**
> 1. `OWNERS.md`, the old `40` build (`B1`–`B5`) / `60` explanation split, and the Dec 24 / Dec 31 `cs2:G202` sessions **no longer apply**.
> 2. **You may keep improving the project until your slot** (after Dec 30). We score the pushed version you demo (if improved after Jan 5, tell examiners which rows changed at the start of the slot).
> 3. **Close ALL AI assistants** before the slot. Every member joins Meet from their own computer with camera/mic on and shares their **entire screen** when questioned; keep your student ID card ready for the camera.

---

## 1. `SELF_ASSESSMENT_REPORT.pdf` Preparation (Due Tue Jan 5, 22:00)

Fill in [`PA6-SELF_ASSESSMENT_REPORT-template-cq2023-3.md`](../reference/rubrics/PA6-SELF_ASSESSMENT_REPORT-template-cq2023-3.md), export to `SELF_ASSESSMENT_REPORT.pdf` at repository root, commit & push, post the commit link on the PA#6 Assignment, and have **one member** submit the PA#6 Google Form.

### Section 1 Ownership Summary Reference (`Who did what`)

| Student ID | Full name | Primary Modules to Reference (Fill exact commits/logs before Jan 5) |
|---|---|---|
| `20120450` | Phạm Hữu Đan | C++ AST hard rules (`src/checker/hard-rules.js`), sanitizer (`src/checker/sanitize.js`), LLM client (`src/checker/llm-client.js`), CI `eval-gate`, structured logs/traces/alerts (`src/obs/`), post-mortem |
| `21120595` | Nguyễn Thành Vinh | Accounts/roles/classes & labs (`src/auth.js`, `src/routes/labs.js`), SQLite WAL queue & worker (`src/worker.js`), human gate 10% pass sampling & Publish (`src/routes/publish.js`), real-time SSE & appeals (`src/routes/events.js`, `src/routes/appeals.js`), HTTPS deployment |
| `23120256` | Trần Đại Hiệp | Hardened Docker C++ sandbox & 9 attack suites (`src/sandbox/runner.js`, `test/sandbox/`), 5 model guardrails `G1`–`G5` (`src/checker/guardrails.js`), dataset CLI checker (`src/cli/check-dataset.ts`), 80-student load test (`load/`) |

---

## 2. Exact 18-Minute Online Slot Script (`60` Build + `40` Workflow)

### Pre-Slot Hardware & Browser Setup (15+ min before expected time)
- **Every member on their own computer:** Signed in to examiner's Google Meet with camera & mic on, student ID card nearby, repository checked out at the pushed demo commit, and **all AI assistants closed**.
- **Demo Computer Ready:** Terminal with tests/eval/checker CLI ready, sharing **entire screen** (not a single tab).
- **5 Separate Browser Windows Signed In (DevTools -> Network tab open):**
  1. `admin` · 2. `ta_a` (Class 1) · 3. `stu1` (Class 1) · 4. `stu2` (Class 1) · 5. `ta_b` (Class 2) + `/ops` dashboard + GitHub commits/CI runs/`AI-LOG.md`/`AGENTS.md` one click away.

### Step-by-Step Execution
1. **Check the Build (1 min):** Show `/api/version` + page footer on HTTPS deployment alongside `git log -1` on the demo computer (commit is pushed).
2. **Main Flow & Features `F1`–`F11` (~7 min, `60` pts):**
   - `ta_a`: Create lab (`sort-merge`, statement, tests, `C1` hard ban-list `-3` pts, `C2` semantic `-4` pts) (`F1`, `F2`). Show `ta_b` gets `404` (`T1`).
   - `stu1`: Submit compliant merge sort -> watch status move `queued -> running -> AC` **without reload** (`F3`, `F4`).
   - `stu2`: Submit compliant-output `std::sort` violation -> watch real-time `AC` (`F3`, `F5`, `F6`).
   - `stu2`: Attempt appeal before Publish -> `409 not-published` (`A1`). Reload page on request (`data survives`).
   - `ta_a`: Open Review Queue -> show hard-rule & LLM verdicts, exact line evidence, TA deductions, `10%` sampled pass, `unsure` guardrail reason (`F7`, `F8`).
   - `ta_a`: Attempt `Publish` while unreviewed -> `409 reviews-pending` (`H2`). Review items -> **Publish** -> `200 OK`.
   - `stu1` & `stu2`: Reload, read published marks (`FAQ-08`, `FAQ-11`).
   - `stu2`: Appeal `C1` -> `ta_a` rejects with reason (visible to `stu2`, `FAQ-13`); show `stu2` cannot reopen (`409`, `FAQ-14`), or TA post-publish accept/adjustment (`FAQ-12`, `A3`). Show `stu1` appealing `stu2` -> `404` (`A2`).
   - `/ops` & Terminal (`F10`, `F11`): Search `stu2`'s `submissionId` -> structured JSON logs, full waterfall trace (`HTTP -> Queue -> Sandbox -> Hard Rules -> LLM -> DB`), metrics dashboard, SLO & fired alert, and CI `eval-gate`.
   - Be ready for any failure-case checks examiners name (`M1`/`M9`, `D1`, `G4`/`G5`, `H2`/`H3`, `T1`, `A1`/`A2`) — must be stopped by the API/server, not just hidden UI buttons.
3. **Your Team's LLM Workflow (4 min, `40` pts — straight from repo, NO slides):**
   - **`W1` (16 pts):** Walk one real change end-to-end: brief (`W1.1`), pre-handoff commit & `git diff` (`W1.2`), post-change test/CI check & result (`W1.3`), what you changed/rejected in assistant output & commit (`W1.4`), matching `AI-LOG.md` entry (`W1.5`).
   - **`W2` (12 pts):** Green test/CI run on demo commit (`W2.1`), one time a check went red because of the assistant + fix commit (`W2.2`), how you prevent assistant from editing tests (`W2.3`, e.g., `CODEOWNERS` / `AGENTS.md` / `CONTRIBUTING.md` / eval SHA-256 check).
   - **`W3` (6 pts):** Project-specific instructions file `AGENTS.md` (`W3.1`), a commit changing it after an incident (`W3.2`), and one line that prevented a later mistake (`W3.3`).
   - **`W4` (6 pts):** Real *Changed / Rejected* lines in `AI-LOG.md` matching commits (`W4.1`), one human gate (`W4.2`: roles/migrations/secrets), and one `Tool: none` task & why (`W4.3`).
4. **Individual Questions (~2 min per member — sets Oral Level `A`–`E` cap):**
   - Teammates stay on camera and stay quiet while each member answers on their own shared screen.

---

## 3. Individual Oral Cheat-Sheet (Oral Levels `A`–`E`)

Practice answering concisely while pointing at exact files, line numbers, commits, tests, and logs:

- **Area A (Read Code):** Trace request -> `src/app.js` -> `src/routes/submissions.js` -> `judge_jobs` -> `src/worker.js` -> `src/sandbox/runner.js` -> `src/checker/hard-rules.js` -> `src/checker/sanitize.js` -> `src/checker/llm-client.js` -> `src/checker/guardrails.js` -> `src/grades.js` (`selectPassSample`) -> `src/routes/publish.js`. Always state **what breaks if a line is deleted**.
- **Area B (Why This Decision):**
  - *Own Docker sandbox vs Judge0:* Saved ~1.8 GB RAM and gave direct control over `M1`–`M9`, at the cost of writing our own stream cap and container wall-clock reaper.
  - *SQLite WAL queue vs Redis:* Atomic enqueue inside the same SQLite transaction as `submissions`, zero extra containers; trade-off is single-node write ceiling.
  - *SSE vs WebSockets vs Polling:* Unidirectional server-to-client status stream using native `text/event-stream` with zero extra npm packages.
- **Area C (How You Know It Works):** Open the exact test file (`test/sandbox/attacks.test.js`, `test/unit/guardrails/`, `test/contract/publish.contract.test.js`), point to real `AI-LOG.md` *Rejected* entries & commits, and walk through the `PA#5` post-mortem from first alert/log line to root-cause commit.
- **Area D (Live Unseen `.cpp` Walkthrough):**
  1. Read constraints: identify `/^Do not (use|call)/i` + backticks handled by `src/checker/hard-rules.ts` (model NOT called for them).
  2. For remaining semantic constraints: comment/PII stripping -> model verdict & evidence lines -> `G1`–`G5` guardrails -> review queue entry (`100%` `violation`/`unsure` + `10%` `pass`).
  3. Follow the [PowerShell runbook](../../PA6.md#checker-rehearsal-and-unseen-input-powershell). Build with `npm run build:server` beforehand, then run `node dist/cli/check-dataset.js --data $caseDir --out -` once on the prepared folder, not a single `.cpp`. Explain any differences. `MODEL_OFF=1` is a hard-rule fallback only.
  4. State why the human gate sits at **Publish** (reviews `100%` of deductions before irreversible student harm while saving TA time vs reviewing every `pass`).
