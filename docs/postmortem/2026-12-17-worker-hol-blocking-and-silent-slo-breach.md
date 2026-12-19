# Incident Post-Mortem — Serial Worker Head-of-Line Blocking & Silent SLO Breach (`2026-12-17`)

**Incident Date:** `2026-12-17` (live production Azure deployment)  
**Environment:** Production (`https://leetkob-hcmus26.malaysiawest.cloudapp.azure.com`, commit [`d9f6b56`](https://github.com/danhuupham/leetkob/commit/d9f6b56))  
**Author:** `20120450` (Phạm Hữu Đan) · **Reviewed by:** `21120595` (Nguyễn Thành Vinh), `23120256` (Trần Đại Hiệp)  
**Status:** Resolved & verified in production (`770e9c0`)

---

## 1. Summary

On December 17, 2026 at `09:35:12 UTC` (`16:35:12 +07:00`), three consecutive C++ submissions (`#4`, `#5`, `#6`) arrived within two seconds on the live Azure production deployment (`d9f6b56`) for Lab `#4` (`sort-merge grading-walk-1512`). Because `leetkob-worker.service` ran with `WORKER_CONCURRENCY=1` and the first submission spent `79.76 seconds` failing over across upstream Gemini tiers, all three submissions breached our `60-second` judge completion SLO (`81.0s`, `84.0s`, and `87.0s` total wait+judge time) while `0` SLO alerts fired. We resolved the silent alerting gap in [PR #38](https://github.com/danhuupham/leetkob/pull/38), raised worker concurrency to `4` in [PR #40](https://github.com/danhuupham/leetkob/pull/40), fixed a SQLite WAL startup lock discovered during rollout in [PR #41](https://github.com/danhuupham/leetkob/pull/41), and verified live alert firing plus a `45.4%` `p95` judge latency reduction under 80-student load.

---

## 2. Impact

- **Who was affected:** All `3` Class 1 student submissions (`#4`, `#5`, `#6`) submitted during the live walkthrough window on Lab `#4` (`sort-merge grading-walk-1512`), plus the polling client that issued `17` consecutive `GET /api/submissions/4` requests waiting for a verdict.
- **Duration:** `89 seconds` of degraded queue latency (`2026-12-17 09:35:12 UTC` to `09:36:41 UTC` / `16:35:12` to `16:36:41 +07:00`), followed by `~40 hours` during which the breach remained undetected due to missing judge-latency and queue-age alerts.
- **Severity of delay:** Submission `#4` took `81.01s` (`model_calls.id=1` latency `79,757ms`); submission `#5` waited `80s` in queue before running for `3.31s` (`84s` total); submission `#6` waited `83s` in queue before running for `4.64s` (`87s` total). All `3 / 3` (`100%`) exceeded the `60s` completion SLO and `2 / 3` exceeded the `45s` queue-wait SLO.
- **Wrongful marks:** **None (`0` wrong marks at any point).** Every submission finished with `AC` and accurate `C1`/`C2` constraint verdicts, and Lab `#4` remained unpublished (`published_at IS NULL`) behind the TA human gate (`FAQ-08`, `FAQ-12`).

---

## 3. Timeline (UTC and ICT `+07:00`)

| Time (UTC) | Time (`+07:00`) | Event | Evidence |
| --- | --- | --- | --- |
| `2026-12-16 07:10:28Z` | `2026-12-16 14:10:28` | Deployed commit `d9f6b56` to Azure VM; `leetkob-worker.service` started with default `WORKER_CONCURRENCY=1`. | Commit [`d9f6b56`](https://github.com/danhuupham/leetkob/commit/d9f6b56); `systemctl status leetkob-worker` (`PID 971931`, active since `2026-12-16 07:10:28 UTC`). |
| `2026-12-17 09:35:11Z` | `2026-12-17 16:35:11` | Lab `#4` (`sort-merge grading-walk-1512`) created in Class 1 (`201 Created`, `368.33ms`). | Production `request_logs.id = 8` (`trace_id = 9ddd5978c4f1d541c89b957eb90b40e5`). |
| `2026-12-17 09:35:12Z` | `2026-12-17 16:35:12` | Submission `#4` accepted (`202`, `4.15ms`) and immediately claimed by the sole worker slot (`judge_jobs.id = 1`). | `request_logs.id = 9` (`trace_id = ebd6cc2d158d423f1ccc3877e4a7355f`); `judge_jobs.id = 1` (`enqueued_at = 09:35:12`, `started_at = 09:35:12`). |
| `2026-12-17 09:35:13Z` | `2026-12-17 16:35:13` | Submission `#5` accepted (`202`, `5.79ms`) and queued behind `#4`. | `request_logs.id = 10` (`trace_id = f2f240566d222fed852a6d5acc3b256e`); `judge_jobs.id = 2` (`enqueued_at = 09:35:13`). |
| `2026-12-17 09:35:14Z` | `2026-12-17 16:35:14` | Submission `#6` accepted (`202`, `3.94ms`) and queued behind `#5`. | `request_logs.id = 11` (`trace_id = 8766cb8b7fb9aa6cc5cb20e7c9a97f91`); `judge_jobs.id = 3` (`enqueued_at = 09:35:14`). |
| `2026-12-17 09:35:15Z`–`09:36:30Z` | `16:35:15`–`16:36:30` | Client polled `GET /api/submissions/4` `17` consecutive times while worker slot 1 remained blocked in multi-model Gemini failover; **zero SLO alerts logged**. | `request_logs.id = 12..28` (`17` `200 OK` polls, `0` `slo.alert` rows). |
| `2026-12-17 09:36:33Z` | `2026-12-17 16:36:33` | Submission `#4` completed after `81,010.15ms` (`model_calls.id = 1` failed over to `gemini-3.5-flash-lite` in `79,757ms`), unblocking `#5` after `80s` in queue. | `journalctl -u leetkob-worker` (`Dec 17 09:36:33`, `durationMs: 81010.15`); `trace_spans.id = 29`; `model_calls.id = 1`; `judge_jobs.id = 2` (`started_at = 09:36:33`). |
| `2026-12-17 09:36:37Z` | `2026-12-17 16:36:37` | Submission `#5` completed in `3,308.49ms` (`model_calls.id = 2`: `1,061ms` on cached `gemini-3.5-flash-lite`), unblocking `#6` after `83s` in queue. | `journalctl -u leetkob-worker` (`Dec 17 09:36:37`, `durationMs: 3308.49`); `trace_spans.id = 32`; `model_calls.id = 2`; `judge_jobs.id = 3` (`started_at = 09:36:37`). |
| `2026-12-17 09:36:41Z` | `2026-12-17 16:36:41` | Submission `#6` completed in `4,638.10ms` (`model_calls.id = 3`: `3,485ms`). Queue returned to depth `0`. | `journalctl -u leetkob-worker` (`Dec 17 09:36:41`, `durationMs: 4638.1`); `trace_spans.id = 34`; `model_calls.id = 3`. |
| `2026-12-19 01:26:40Z` | `2026-12-19 08:26:40` | Incident discovered during pre-PA#5 production audit of `systemctl status leetkob-worker` and SQLite `judge_jobs`/`model_calls`. | Production audit query on `leetkob.sqlite` (`judge_jobs` IDs `1–3`, `model_calls` IDs `1–3`). |
| `2026-12-19 01:44:22Z` | `2026-12-19 08:44:22` | Merged [PR #38](https://github.com/danhuupham/leetkob/pull/38) (`116bd55`) adding per-stage cross-queue spans, `oldestQueuedJobAgeSec` / `judgeLatencyMs` metrics, and persisted `alert_events` SLO alerting. | Commits [`8cb6468`](https://github.com/danhuupham/leetkob/commit/8cb6468) + [`106a6bb`](https://github.com/danhuupham/leetkob/commit/106a6bb); CI Run [`50426459158`](https://github.com/danhuupham/leetkob/actions/runs/50426459158) (all green). |
| `2026-12-19 01:52:33Z`–`01:58:27Z` | `08:52:33`–`08:58:27` | Baseline Load Test #1 (`0f53300`, `WORKER_CONCURRENCY=1`) reproduced single-worker saturation (`p95 = 333.39s`, drain `358.27s`) and verified all 3 new SLO alerts firing (`01:52:33Z`, `01:53:17Z`, `01:53:36Z`) and resolving (`01:56:04Z`, `01:58:27Z`). | [`load/RESULT.md`](../../load/RESULT.md); `alert_events` IDs `1–5`; `request_logs` IDs `6546`, `8491`. |
| `2026-12-19 02:07:27Z` | `2026-12-19 09:07:27` | Merged [PR #40](https://github.com/danhuupham/leetkob/pull/40) (`65f3ea1`, commit `8592985`) raising default `WORKER_CONCURRENCY` `1 → 4`, poll interval `1000ms → 250ms`, and `busy_timeout` `5000ms → 10000ms`. | Commit [`8592985`](https://github.com/danhuupham/leetkob/commit/8592985); CI Run [`50428812324`](https://github.com/danhuupham/leetkob/actions/runs/50428812324) (all green). |
| `2026-12-19 02:08:12Z` | `2026-12-19 09:08:12` | Secondary deploy incident caught: `leetkob-app-1` exited with `SQLITE_BUSY` on `PRAGMA journal_mode = WAL` because `busy_timeout` was set *after* WAL while the 4-slot worker held a write lock. | `docker logs leetkob-app-1` (`dist/db.js:97`, `ERR_SQLITE_ERROR`, `errcode: 5`). |
| `2026-12-19 02:11:28Z` | `2026-12-19 09:11:28` | Merged [PR #41](https://github.com/danhuupham/leetkob/pull/41) (`770e9c0`, commit `9f8306d`) setting `PRAGMA busy_timeout` before WAL check + `restart: unless-stopped`; deployed cleanly (`200 OK`) and verified `45.4%` `p95` reduction in Tuned Load Test #2 (`02:12:22Z`–`02:16:10Z`). | Commit [`9f8306d`](https://github.com/danhuupham/leetkob/commit/9f8306d); CI Run [`50429832966`](https://github.com/danhuupham/leetkob/actions/runs/50429832966); [`load/RESULT.md`](../../load/RESULT.md) (Lab `#6`, `80/80` done in `228.34s`). |

> **Log retention note:** Early `request_logs` IDs `8–28` were recorded during the initial `01:26:40Z` audit and later rotated out under the original `10,000`-row retention window during Load Tests #1/#2 (before commit `ece935e` raised `MAX_LOG_ROWS` to `30,000` and exempted `slo.alert.*`). The Dec 17 execution spans (`trace_spans` IDs `9`, `10`, `11`, `29`, `32`, `34`) and `judge_jobs`/`model_calls` rows remain live and inspectable via `/api/ops/submissions/{4,5,6}/trace`.

---

## 4. Detection

- **How we found out:** Manually, during a pre-PA#5 inspection of `systemctl status leetkob-worker` and SQLite `judge_jobs`/`model_calls` on the Azure VM (`2026-12-19 01:26:40 UTC`), approximately **`40 hours`** after the Dec 17 incident occurred.
- **Why monitoring missed it at the time:**
  1. `src/app.ts` at `d9f6b56` evaluated `evaluateSloAlerts()` **exclusively inside `if (status >= 500)`** (`src/app.ts:108`). Because every HTTP request during the incident returned `200` or `202`, the alert engine literally never executed.
  2. `MetricsRegistry` (`src/obs/metrics.ts`) tracked only HTTP latency and queue depth (`> 50`), with no metric for `oldestQueuedJobAgeSec` or end-to-end `judgeLatencyMs`.
  3. Alerts were written only to transient logs, never persisted to an `alert_events` history table.
- **Would our Criterion 3 alert catch it today?** **Yes, automatically within 45–60 seconds.** `src/worker.ts`, `src/server.ts`, and `src/app.ts` now evaluate `evaluateSloAlerts()` on a 10-second loop and on submissions/completions, persisting firing and resolution transitions to `alert_events` and writing matching `slo.alert.firing` / `slo.alert.resolved` structured log lines (`request_logs`, immune from log pruning). On a replay of Dec 17's 81s stall, `queue-wait-age` (`> 45s`) fires at `T+45s` and `judge-p95-latency` (`> 60s`) fires as soon as job `#4` completes at `T+81s` — proven live in `alert_events` IDs `2`, `3`, `7`, and `9` (`2026-12-19 01:53:17Z`–`02:13:53Z`).

---

## 5. Root Cause

The incident was caused by three interacting mechanisms verified in code and production telemetry:

1. **Serial single-slot worker head-of-line blocking (`src/config.ts:62` at `d9f6b56`):**  
   `loadConfig()` defaulted `WORKER_CONCURRENCY` to `1` (`Number(env.WORKER_CONCURRENCY || 1)`), and `/etc/systemd/system/leetkob-worker.service` did not override it. Because `startWorkerLoop()` ran a single `runSlot()` coroutine, any job blocked on network I/O stalled the entire FIFO queue even when CPU (`78%` idle) and memory (`3.0 GiB` free) had abundant capacity.
2. **Cold multi-model failover latency ahead of `overloadedModels` warm-up (`src/checker/llm-client.ts:488-592`):**  
   In a freshly started worker process, `overloadedModels` is empty. When submission `#4` triggered the first semantic call (`model_calls.id = 1`), `callGeminiModel()` probed primary models sequentially with `attemptTimeoutMs = 25000ms` until hitting `gemini-3.5-flash-lite` at `79,757ms`. Once `overloadedModels` cached the 180s cooldown, `#5` (`1,061ms`) and `#6` (`3,485ms`) finished immediately — proving the bottleneck was serial blocking behind `#4`'s cold failover, not steady-state throughput.
3. **500-gated alert evaluation & missing worker-side metrics (`src/app.ts:108`, `src/obs/metrics.ts` at `d9f6b56`):**  
   Because `evaluateSloAlerts()` only ran when `res.statusCode >= 500`, healthy `202 Accepted` traffic could accumulate arbitrary queue wait and judge latency without ever triggering an alert or writing an alert history record.
4. **Compounding rollout bug (`src/db.ts:117-120` at `65f3ea1`):**  
   When rolling out `WORKER_CONCURRENCY=4`, `open()` called `PRAGMA journal_mode = WAL;` *before* `PRAGMA busy_timeout = 10000;`. While the 4-slot worker held a brief SQLite write lock, the newly recreated `leetkob-app-1` container ran `PRAGMA journal_mode = WAL` with `busy_timeout = 0`, immediately crashed with `ERR_SQLITE_ERROR (5): database is locked`, and stayed exited because `compose.yaml` lacked `restart: unless-stopped`.

---

## 6. Fix

1. **Observability, Cross-Queue Tracing & Persisted SLO Alerts — [PR #38](https://github.com/danhuupham/leetkob/pull/38) (`116bd55`, commits [`8cb6468`](https://github.com/danhuupham/leetkob/commit/8cb6468) + [`106a6bb`](https://github.com/danhuupham/leetkob/commit/106a6bb)):**
   - Added `migrations/005_pa5_obs_enhancements.sql` (`submission_id` indexes on `request_logs`/`trace_spans` and `alert_events` table).
   - Recorded fine-grained cross-queue spans (`http.submit` → `queue.wait` → `sandbox.run` → `checker.hard_rules` → `checker.llm_call` [model/tokens/cost] → `db.store_verdicts`), added `oldestQueuedJobAgeSec` and `judgeLatencyMs` to `MetricsRegistry`, and wired periodic 10s SLO evaluation + `alert_events` persistence in `app.ts`, `server.ts`, and `worker.ts`.
   - **Verification:** CI Run [`50426459158`](https://github.com/danhuupham/leetkob/actions/runs/50426459158) (`gates`, `e2e`, `sandbox`, `eval-gate` all green), unit test `MetricsRegistry tracks queue age, judge latency... and SLO alert persistence` (`test/unit/observability.test.ts`), and contract test `End-to-end submission trace crosses HTTP -> queue -> sandbox -> hard rules -> model -> stored verdicts` (`test/contract/ops-and-idem.contract.test.ts`).
2. **Worker Concurrency Pool Tuning — [PR #40](https://github.com/danhuupham/leetkob/pull/40) (`65f3ea1`, commit [`8592985`](https://github.com/danhuupham/leetkob/commit/8592985)):**
   - Raised default `WORKER_CONCURRENCY` to `4`, shortened idle poll interval to `250ms`, and increased SQLite `busy_timeout` to `10000ms`.
   - **Verification:** CI Run [`50428812324`](https://github.com/danhuupham/leetkob/actions/runs/50428812324) (all green) and Tuned Load Test #2 (`load/RESULT.md`), cutting 80-student `p50` from `236.77s → 124.14s` (`−47.6%`), `p95` from `333.39s → 181.94s` (`−45.4%`), and drain time from `358.27s → 228.34s` (`−36.3%`) with `80/80` completions and `0` 5xx.
3. **SQLite Startup Lock & Auto-Restart Hardening — [PR #41](https://github.com/danhuupham/leetkob/pull/41) (`770e9c0`, commit [`9f8306d`](https://github.com/danhuupham/leetkob/commit/9f8306d)):**
   - Reordered `PRAGMA busy_timeout = 10000` ahead of a conditional `PRAGMA journal_mode = WAL` check in `src/db.ts` and added `restart: unless-stopped` to `compose.yaml`.
   - **Verification:** CI Run [`50429832966`](https://github.com/danhuupham/leetkob/actions/runs/50429832966) (all green), regression test `open() sets busy_timeout before WAL check...` (`test/contract/ops-and-idem.contract.test.ts`), and clean zero-error Azure deploy at `770e9c0`.

---

## 7. Follow-Up Actions

| Action | Category | Owner | Status | Evidence |
| --- | --- | --- | --- | --- |
| Add `judge-p95-latency` (`> 60s`) and `queue-wait-age` (`> 45s`) SLO alerts with persisted `alert_events` + unpruned `slo.alert.*` logs and unit/contract tests | **Detection** | `20120450` (Phạm Hữu Đan) | **Done** | [PR #38](https://github.com/danhuupham/leetkob/pull/38) (`8cb6468`, `106a6bb`), `test/unit/observability.test.ts` |
| Tune default `WORKER_CONCURRENCY=4`, `250ms` poll, and `10000ms` SQLite `busy_timeout`; validate with 80-student load test | **Mitigation / Capacity** | `23120256` (Trần Đại Hiệp) | **Done** | [PR #40](https://github.com/danhuupham/leetkob/pull/40) (`8592985`), [`load/RESULT.md`](../../load/RESULT.md) |
| Set `PRAGMA busy_timeout` before WAL mode check and enable `restart: unless-stopped` with lock-contention regression test | **Reliability / Deploy** | `20120450` (Phạm Hữu Đan) | **Done** | [PR #41](https://github.com/danhuupham/leetkob/pull/41) (`9f8306d`), `test/contract/ops-and-idem.contract.test.ts` |
| Expose read-only `/ops` browser UI + `GET /api/ops/submissions/:id/trace` so any single submission ID reveals all pipeline spans and logs | **Observability** | `21120595` (Nguyễn Thành Vinh) | **Done** | [PR #38](https://github.com/danhuupham/leetkob/pull/38) (`106a6bb`), `frontend/src/components/OpsDashboard.tsx` |
| Add optional outbound webhook notification (Discord/Slack) on `slo.alert.firing` transitions for passive paging | **Detection (Post-PA#5)** | `21120595` (Nguyễn Thành Vinh) | **Open** | Scheduled post-PA#5 marking window (`PA#6` polish) |
