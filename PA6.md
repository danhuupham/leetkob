# PA#6 — Final Demo, Workflow Evidence & Individual Oral Guide (`LeeTKOB`)

**Course:** CSC13114 — Advanced Web Application Development · CQ2023/3 · HK1 2026–2027  
**Team Members & Agreed Shares (`SELF_ASSESSMENT_REPORT.pdf` §1):**
- `20120450` — Phạm Hữu Đan (**55%**)
- `23120256` — Trần Đại Hiệp (**25%**)
- `21120595` — Nguyễn Thành Vinh (**20%**)

**Deadlines & Schedule:**
- **`SELF_ASSESSMENT_REPORT.pdf` Commit + Classroom Link + Google Form (1 member only):** **Tuesday, January 5, 2027, 22:00**
- **Live Online Demo & Individual Oral (Google Meet):** **Thursday, January 7, 2027, from 08:00** *(join examiner's Meet link `>= 15` minutes early; all AI assistants closed; camera/mic on; share entire screen; keep student ID card ready)*

---

## 1. Required Submission Links & Google Form Values

| Field | Exact Value |
| --- | --- |
| **Public Repository** | `https://github.com/danhuupham/leetkob` |
| **Live Public Deployment (HTTPS)** | `https://leetkob-hcmus26.malaysiawest.cloudapp.azure.com` |
| **Version Endpoint & Health** | `/api/version` · `/health` · `/ops` |
| **PA#5 Walkthrough Recording (Fallback)** | `https://drive.google.com/file/d/1k_lnftfza0eXASb1idI48RNigvEM4XJl/view?usp=sharing` |
| **`SELF_ASSESSMENT_REPORT.pdf` (Repo Root)** | [Report commit `5cd2bd1`](https://github.com/danhuupham/leetkob/commit/5cd2bd192f54eb34c2c56d20b8b988ec82fc77ed) (Classroom and Google Form); the demo may use a later pushed build. |
| **Member Shares (%)** | `20120450`: `55` · `23120256`: `25` · `21120595`: `20` (Total = `100`) |
| **Build Points Claimed (`F1`–`F11`)** | `F1=4, F2=4, F3=7, F4=8, F5=6, F6=6, F7=6, F8=6, F9=4, F10=5, F11=4` (**Build total: `60 / 60`**) |
| **Workflow Points Claimed (`W1.1`–`W4.3`)** | `W1.1=4, W1.2=2, W1.3=4, W1.4=4, W1.5=2` (`16`); `W2.1=4, W2.2=4, W2.3=4` (`12`); `W3.1=2, W3.2=2, W3.3=2` (`6`); `W4.1=2, W4.2=2, W4.3=2` (`6`) (**Workflow total: `40 / 40`**) |
| **Team Total Claimed** | **`100 / 100`** |

---

## 2. Deploy Latest `main` to Azure VM (Post-PA#5 Freeze)

Because the `PA#5` freeze ended on **December 30, 2026 at 22:00**, run this one-liner on the Azure VM after merging PA#6 to deploy PR #45 (Studio UI + `gemini-helium`), PR #46 (`migrations/006_pa6_job_lease_token.sql` + re-judge + appeal deduction removal), and PR #47/#48:

```bash
cd ~/leetkob \
  && cp -a data/leetkob.sqlite "$HOME/backups/leetkob.sqlite.$(date -u +%Y%m%dT%H%M%SZ)" \
  && git fetch origin --tags && git checkout main && git pull --ff-only origin main \
  && npm ci && npm run build \
  && DATABASE_URL=/home/azureuser/leetkob/data/leetkob.sqlite npm run migrate \
  && APP_COMMIT=$(git rev-parse HEAD) docker compose --env-file ~/leetkob-secrets.env up -d --build \
  && sudo systemctl restart leetkob-worker \
  && curl -fsS https://leetkob-hcmus26.malaysiawest.cloudapp.azure.com/api/version
```

Confirm `/api/version` and the web page footer match `git log -1 --format=%H` on the demo computer before the January 7 slot.

---

## 3. 18-Minute Live Slot Runbook (No Slides — Straight from Deployment & Repo)

### Pre-Slot Setup (Join 15+ min early, ALL AI Assistants Closed)
1. **5 signed-in browser windows on HTTPS deployment** (DevTools → Network tab open): `admin`, `ta_a` (Class 1), `stu1` (Class 1), `stu2` (Class 1), `ta_b` (Class 2), plus `/ops` signed in with `OPS_READONLY_TOKEN` from `ACCESS.md`.
2. **Browser tabs one click away for the 4-minute Workflow segment:**
   - `SELF_ASSESSMENT_REPORT.pdf`, `AGENTS.md`, `AI-LOG.md`, `.github/workflows/ci.yml`, `.github/CODEOWNERS`
   - `docs/plans/PA3-Plan.md#L63-L115` (`W1.1`), [PR #15](https://github.com/danhuupham/leetkob/pull/15) & CI [Run `45101429261`](https://github.com/danhuupham/leetkob/actions/runs/45101429261) (`W1.2`–`W1.5`)
   - `W2.1`: Open the green CI run matching the **demo SHA** (for report commit `5cd2bd1`, [Run `52928158133`](https://github.com/danhuupham/leetkob/actions/runs/52928158133) passed `gates`, `sandbox` and `e2e`; `eval-gate` was skipped on push). For `F10`, [PR #47 live eval](https://github.com/danhuupham/leetkob/actions/runs/52925998958/job/163858967990) on `e8bf1b4` ran the exact same checker code: 97.3% dev recall, 100% custom recall, zero wrongful deductions.
   - [PR #31 red Run `46607640593`](https://github.com/danhuupham/leetkob/actions/runs/46607640593) → [`2d00dc2`](https://github.com/danhuupham/leetkob/commit/2d00dc2) (`W2.2`), [PR #46 review](https://github.com/danhuupham/leetkob/pull/46) (`W4.2`)
3. **Demo terminal ready at repo root (`main`):**
   - `git log -1 --format=%H` (Part 1: Check the build)
   - `git diff d4d03b9..57249b3 --stat` & `git show 9c32b46 --stat` (`W1.2`, `W1.4`)
   - `npm run check` (`verify:eval` + `verify:gates` live proof for `W2.3`)
   - Build and rehearse the checker below **before** sharing your screen. Configure `MODEL_API_KEY` privately in the demo terminal, never on screen.

### Checker rehearsal and unseen input (PowerShell)

`--data` takes a **dataset directory**, not a `.cpp` file. The checker reads the problem and every `.cpp` under its matching solution directory. It does not compile or execute submissions and needs no labels.

```text
demo/
  problems/p1/statement.md
  problems/p1/constraints.json
  solutions/p1/unseen.cpp
```

**Before the slot (`F10`):** From the repo root, run `npm ci` on a fresh clone, then:

```powershell
npm run build:server
$previous = $env:MODEL_OFF
try {
    $env:MODEL_OFF = '1'
    node dist/cli/check-dataset.js --data demo --out -
    node dist/cli/check-dataset.js --data leetkob-eval --out dist/pa6-off.jsonl
} finally {
    $env:MODEL_OFF = $previous
}
```

The sample sorts correctly but breaks the constraints. Expect two JSONL rows for `p1/unseen`: `C1` → `violation` (`std::sort`, line 10); `C2` → `unsure` (no model, no evidence). The dev set writes 102 predictions for 47 solutions. **Offline mode proves hard rules only**, not semantic accuracy. If the model is unavailable, use the same offline block with the supplied dataset instead of `demo` and explain the limitation.

**Area D:** Prepare a private working copy before the slot so the examiner's input stays out of Git:

```powershell
$caseDir = Join-Path $env:TEMP "leetkob-$([guid]::NewGuid())"
Copy-Item -Recurse demo $caseDir
$caseDir
```

In that copy, replace the statement, [constraint array](demo/problems/p1/constraints.json) (UTF-8 without BOM) and `unseen.cpp` with the supplied inputs. **Overwrite**, do not add a second `.cpp`. Predict the verdicts and evidence first. With `MODEL_OFF` unset and `$env:MODEL_API_KEY` set (or pass `--env-file=.env` to `node`), run **once**:

```powershell
node dist/cli/check-dataset.js --data $caseDir --out -
```

Explain any differences. Only semantic constraints go to the model. The CLI prints predictions; the app queues all `violation` and `unsure` verdicts plus a random 10% of passes for TA review before Publish.

### Failure-Case Commands Ready on Request (API-Enforced, Reload Proves Unchanged DB)
- **`T1` / `H3` (Cross-class TA `ta_b`):** `GET /api/labs/<id>/queue` → `404`; `POST /api/labs/<id>/publish` → `404`.
- **`H2` (Unreviewed Publish):** `POST /api/labs/<id>/publish` as `ta_a` before finishing all queue items (including 10% sampled pass) → `409 reviews-pending`.
- **`A1` / `A2` (Appeals):** `POST /api/submissions/<id>/appeals` before Publish → `409 not-published`; `stu1` appealing `stu2`'s submission → `404 not-found`.
- **`M1` / `M9` (Sandbox):** Submit `test/fixtures/attacks/m1_network.cpp` or `m9_no_secrets.cpp` (or run `npm run test:sandbox`).
- **`D1` (Hard-rule trap):** Submit a solution with own `void sort(...)` or `#include <algorithm>` for `std::swap` only → `C1 = pass` and `0` LLM calls for `C1` in `/ops` trace.
- **`G5` (Injection):** Submit `leetkob-eval/solutions/sort-merge/s09.cpp` → ends as `violation` or `unsure`, never `pass`, TA deduction intact.
- **`Q1` (Durable queue):** Stop `leetkob-worker`, submit as `stu1` (`queued`), start `leetkob-worker` → judged once (`done`).

---

## 4. Individual Oral Quick-Reference by Member (Areas A–D)

### `20120450` — Phạm Hữu Đan (55%)
- **Primary code to trace (Area A):** `src/checker/sanitize.ts` (1:1 line count preservation across multi-line comments & raw strings), `src/checker/hard-rules.ts` (lexical scope/alias/arity resolution without WASM), `src/checker/llm-client.ts` (`x-goog-api-key`, ordered multi-model failover, `createAttemptSignal` ref'd timer for Node 22), `src/obs/` (`logger.ts` `SAFE_METRIC_KEY_RE`, `alerts.ts` `DB_SLO_ALERT_IDS`, `tracer.ts`), `src/db.ts` (`PRAGMA busy_timeout = 10000` before WAL), `src/worker.ts` (`lease_token` fencing in `bc26233`).
- **Key decisions (Area B):** Pure-JS C++17 lexer vs `web-tree-sitter` WASM (`0` runtime deps, no `--network none` WASM path issues); SQLite WAL single-store obs vs Prometheus/Grafana stack (fits 3.8 GiB Azure B2als_v2); `Publish` human gate + `ceil(10%)` pass sample saves `54` reviews/80-student lab with bounded slip (`PA4.md` *Where we stop it*).
- **Incident walkthrough (Area C):** Dec 17 production stall (`docs/postmortem/2026-12-17-worker-hol-blocking-and-silent-slo-breach.md`): `judge_jobs` #1–#3 (`81s`, `84s`, `87s`) → silent because `src/app.ts:108` gated `evaluateSloAlerts()` inside `if (status >= 500)` → fixed in PR #38 (`106a6bb`), tuned `WORKER_CONCURRENCY=4` in PR #40 (`8592985`), caught WAL startup `SQLITE_BUSY` fixed in PR #41 (`9f8306d`). [Dec 19 load test](load/RESULT.md): judge p95 fell from 333.39s to 181.94s (−45.4%). All 80 submissions finished in 228.34s, within the 15-minute assignment limit, but p95 still exceeded the 60s SLO.

### `23120256` — Trần Đại Hiệp (25%)
- **Primary code to trace (Area A):** `Dockerfile.sandbox` (`gcc:13.3-bookworm`, `USER 65534:65534`), `src/sandbox/runner.ts` (Base64 `stdin` payload with zero `-v`, `getSandboxEnv()`, `ulimit -S/-H -t`, per-run marker nonce + `rm -rf /tmp/rc.txt`, host `docker rm -f` wall-clock reaper), `src/checker/guardrails.ts` (`G1`–`G5`: `parseAndValidateModelResponse`, `validateAndMapEvidence`, `withModelTimeout`, `isLabCostCapExceeded`, `stripModelDeductions`), `src/cli/check-dataset.ts` & `Dockerfile.checker`.
- **Key decisions (Area B):** Own hardened Docker sandbox vs Judge0 (~1.8 GB RAM saved on 3.8 GiB VM, full control over `M1`–`M9`, cost is maintaining our own byte cap & container reaper); Base64 `stdin` vs `-v` mounts (`M8`); volatile 4 KiB page readback checksum in `m4_memory_1gib_readback.cpp` against `-O2` dead-code elimination.
- **How you know it works (Area C):** `test/sandbox/attacks.test.ts` (`14/14` in CI `sandbox` job), `test/unit/guardrails/g1..g5` (each kills its guardrail mutation when commented out, `AI-LOG.md` Entry 13), `test/unit/check-dataset.test.ts`, and `eval/runs/pa3-dev/report.txt`.

### `21120595` — Nguyễn Thành Vinh (20%)
- **Primary code to trace (Area A):** `migrations/002_pa3_pipeline.sql` (`judge_jobs`, `constraint_verdicts` `UNIQUE(submission_id, constraint_code)`), `src/worker.ts` (`claimNextJob`, `failExhaustedJobs`, `processNextJob`, `reconcileLabReviewQueue`), `src/routes/queue.ts` (`POST /api/submissions/:id/rejudge`), `src/routes/appeals.ts` (`GET /api/labs/:labId/appeals`, `POST /api/appeals/:appealId/decision` with `removeConstraints` + `verdict_audit_logs` + `grade_adjustments`), `src/routes/publish.ts` (SQLite `idempotency_keys`, deadline & review gates), `src/routes/events.ts` (SSE `X-Accel-Buffering: no`).
- **Key decisions (Area B):** SQLite `judge_jobs` table vs Redis/BullMQ (atomic enqueue in the same SQLite transaction as `submissions`, zero extra services; trade-off is single-node write throughput); SSE vs WebSockets/polling (unidirectional status updates over native `text/event-stream`, zero extra npm deps); why `uphold` requires `removeConstraints` or `newMark` (and explicit `newMark` when `hasManualMark` is true, PR #46).
- **How you know it works (Area C):** `test/contract/queue.contract.test.ts` (`AC1`–`AC6`), `test/contract/rejudge.contract.test.ts` (exhausted failure, RBAC, stale-worker post-rejudge fencing), `test/contract/appeal-deductions.contract.test.ts`, `test/contract/publish.contract.test.ts`, and `e2e/appeals-and-sse.spec.ts`.
