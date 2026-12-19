# Load Test Results — 80 Concurrent Submissions (`PA#5` Criterion 4)

**Target URL:** `https://leetkob-hcmus26.malaysiawest.cloudapp.azure.com` (Azure `malaysiawest`, `Standard_B2als_v2`: `2 vCPU`, `3.8 GiB RAM`, `0 swap`, Caddy HTTPS + Docker `leetkob-app` + host `leetkob-worker.service` + hardened `M1`–`M9` Docker sandbox)  
**Workload:** `80` distinct student accounts (`load_stu_01`..`load_stu_80`), each submitting once to the same newly created C++17 Merge Sort lab (`3` hidden tests, hard-rule `C1`: ``Do not use `std::sort` ``, semantic `C2`: `Implement merge sort (divide and conquer), not an O(N^2) sorting algorithm`), all `80` submissions dispatched within `10 seconds` with unique `Idempotency-Key` headers.  
**Sandbox Status:** All nine sandbox minimums (`M1`–`M9`: `--network none`, CPU/wall limits, `256 MiB` memory+swap cap, `--pids-limit 16`, `1 MiB` output cap, non-root `65534:65534`, `--read-only`, no host mounts/Docker socket, zero secrets) remained **ON** throughout every run.

---

## 1. Before vs. After Tuning Summary

| Metric | Baseline #1 (`WORKER_CONCURRENCY=1`) | Tuned #2 (`WORKER_CONCURRENCY=4`) | Delta |
| --- | ---: | ---: | ---: |
| **Run Timestamp (UTC / +07:00)** | `2026-12-19 01:52:26Z` (`08:52:26 +07`) | `2026-12-19 02:12:22Z` (`09:12:22 +07`) | — |
| **Server Commit** | [`0f53300`](https://github.com/danhuupham/leetkob/commit/0f533004f2e9979519b241209b59ee239cd73b8a) | [`770e9c0`](https://github.com/danhuupham/leetkob/commit/770e9c04543b4a91cd9678fc70f720463685b159) | [PR #40](https://github.com/danhuupham/leetkob/pull/40) (`8592985`) + [PR #41](https://github.com/danhuupham/leetkob/pull/41) (`9f8306d`) |
| **Lab ID** | Lab `#5` | Lab `#6` | Fresh open lab per run |
| **Dispatch Window (80 distinct accounts)** | `4.84 s` (`<= 10s`) | `5.06 s` (`<= 10s`) | Both `< 10s` |
| **Accepted (`202`) / Final Judged (`done`)** | `80 / 80` (`0` failed) | `80 / 80` (`0` failed) | `100%` completion |
| **Server `5xx` / `429` Retries / Created Twice** | `0` / `0` / `0` | `0` / `0` / `0` | Zero lost, zero duplicated |
| **HTTP Submit Latency (`p50` / `p95`)** | `169.56 ms` / `313.66 ms` | `427.41 ms` / `1173.64 ms` | Well under `5000 ms` API SLO |
| **Submit-to-Judge Time (`p50`)** | `236.77 s` (`236,768.9 ms`) | **`124.14 s` (`124,144.5 ms`)** | **−47.6%** |
| **Submit-to-Judge Time (`p95`)** | `333.39 s` (`333,393.8 ms`) | **`181.94 s` (`181,939.3 ms`)** | **−45.4%** (`3.0m` vs `15m` limit) |
| **Queue Drain Time** | `358.27 s` (`5m 58s`) | **`228.34 s` (`3m 48s`)** | **−36.3%** (`130s` faster) |
| **Submissions Reaching Model** | `80 / 80` (`80 ok`, `0` err, `0` timeout) | `80 / 80` (`78 ok`, `0` err, `2` timeout) | `2` timeouts safely handled as `unsure [model-timeout]` (`G3`) |
| **Measured Model Cost vs. `$0.50` Cap** | **`$0.064389 USD`** (`12.9%` of cap) | **`$0.026038 USD`** (`5.2%` of cap) | `0` cost-capped calls |
| **Constraint Check Accuracy (80 AC subs)** | `C1`: `76` pass, `4` violation (`hard_rule`) · `C2`: `72` pass, `8` violation (`model`) | `C1`: `76` pass, `4` violation (`hard_rule`) · `C2`: `70` pass, `8` violation, `2` unsure (`model-timeout`) | `0` wrongful deductions |

---

## 2. What Saturated First & What We Changed Because of It

### Primary Saturation in Baseline #1 (`0f53300`): Single Judge Worker Slot (`WORKER_CONCURRENCY=1`)
During Baseline #1 at `2026-12-19 01:53:28 UTC` (62 seconds into the run), direct host telemetry on the Azure VM proved that **neither CPU nor memory nor SQLite nor Gemini rate limits saturated first**:

- **Worker Slots (SATURATED):** `queued=72`, `running=1`, `oldestQueuedJobAgeSec=66.8s` — all three SLO alerts (`queue-backlog`, `queue-wait-age`, `judge-p95-latency`) fired organically in production.
- **VM CPU (Underutilized):** `vmstat` measured `78%` idle (`2%` user, `2%` sys, `19%` iowait) on the 2-vCPU VM while the single worker slot spent ~70% of each job blocked waiting on Gemini HTTPS responses (`avg 1.33s–4.73s`) and sequential Docker sandbox teardown (`~1.4s`).
- **VM Memory (Abundant):** `3,061 MiB` available out of `3,906 MiB` (`21.6%` used; worker RSS `92.7 MiB`).
- **Gemini API:** `80 / 80` calls succeeded (`28` on `gemini-4-hydrogen`, `23` on `gemini-3.5-flash-lite`, `29` on `gemini-3-flash-preview`; `$0.064389 USD` total).

### Code Changes Made Because of Baseline #1
1. **Worker Concurrency & SQLite Write Contention Tuning — Commit [`8592985`](https://github.com/danhuupham/leetkob/commit/8592985) ([PR #40](https://github.com/danhuupham/leetkob/pull/40), merged at `65f3ea1`):**
   - Raised default `WORKER_CONCURRENCY` from `1` to `4` in `src/config.ts`, `compose.yaml`, and `.env.example` so `g++` sandbox compilation on 2 vCPUs overlaps cleanly with Gemini network I/O across 4 slots (keeping worst-case sandbox RAM `4 × 256 MiB = 1 GiB` safely within `3.0 GiB` free RAM).
   - Lowered default `startWorkerLoop` idle poll interval from `1000ms` to `250ms` in `src/worker.ts`.
   - Raised SQLite WAL `PRAGMA busy_timeout` from `5000ms` to `10000ms` in `src/db.ts` for concurrent burst writes.
2. **Startup Lock Hardening Caught Deploying PR #40 — Commit [`9f8306d`](https://github.com/danhuupham/leetkob/commit/9f8306d) ([PR #41](https://github.com/danhuupham/leetkob/pull/41), merged at `770e9c0`):**
   - When recreating `leetkob-app-1` while the 4-slot worker held a brief SQLite write lock, `open()` failed with `SQLITE_BUSY` because `PRAGMA journal_mode = WAL` ran *before* `PRAGMA busy_timeout`. Fixed `src/db.ts` to set `PRAGMA busy_timeout = 10000` first, skip redundant `WAL` switches when already in WAL mode, and added `restart: unless-stopped` in `compose.yaml` + a lock-contention regression test.

### Secondary Bottleneck Observed in Tuned #2 (`770e9c0`)
At `WORKER_CONCURRENCY=4`, drain time dropped **36.3%** (`358.27s → 228.34s`), `p50` dropped **47.6%** (`236.77s → 124.14s`), and `p95` dropped **45.4%** (`333.39s → 181.94s`). At `02:12:51Z`, the VM still had `66%` CPU idle and `3,085 MiB` available RAM (`running=4`, `oldestAgeSec=29.5s`). The remaining latency came from **upstream Gemini API cold failover latency** under simultaneous 4-way burst calls:
- `2` initial calls on `gemini-4-hydrogen` hit the `G3` `90s` model timeout and were cleanly converted to verdict `unsure` (`unsureReason: "model-timeout"`, `0` wrongful deductions, `unsure` rate `2/160 = 1.25% <= 20%`).
- `5` calls succeeded on `gemini-3.8-flash` (`avg 38.6s`), after which the 180s `overloadedModels` cache shifted the remaining `73` calls onto `gemini-3.5-flash-lite` (`61 ok`, `avg 3.31s`) and `gemini-3-flash-preview` (`12 ok`, `avg 1.57s`), bringing total lab spend down to **`$0.026038 USD`** (`5.2%` of the `$0.50` cap).
- **Note for Marking Re-Run Variance:** Depending on upstream Gemini provider load when markers re-run the load container, `p95` can vary by roughly `±60–90s` if primary models experience cold failover before shifting to Flash/Lite tiers, and if upstream pricing/fallback tiers consume `$0.50`, the per-lab `G4` cost cap will safely convert remaining semantic verdicts to `unsure [cost-cap-exceeded]` without failing any submission.

---

## 3. Live Observability Dashboard Screenshots (Taken Mid-Run)

### Baseline #1 Mid-Run (`/ops` at `2026-12-19 01:53:34 UTC`, `WORKER_CONCURRENCY=1`, `73 queued`, `running=1`, `2 FIRING` alerts)

![Baseline #1 Ops Dashboard during load test showing single-worker saturation and firing SLO alerts](dashboard-baseline.png)

### Tuned #2 Mid-Run (`/ops` at `2026-12-19 02:12:53 UTC`, `WORKER_CONCURRENCY=4`, `running=4`, `oldestAgeSec=29.5s`, persisted firing/resolved alert history)

![Tuned #2 Ops Dashboard during load test showing 4 active worker slots and persisted alert history](dashboard-tuned.png)

---

## 4. Exact Container Command & Verbatim Script Outputs

### Reproducible Docker Command (Zero Mounts, Network Only)

Export `ADMIN_PASSWORD` and `LOAD_STUDENT_PASS` from `ACCESS.md` first, then run:

```bash
docker build -f load/Dockerfile -t leetkob-load load
docker run --rm \
  -e BASE_URL="https://leetkob-hcmus26.malaysiawest.cloudapp.azure.com" \
  -e CLASS_ID=2 \
  -e ADMIN_USERNAME=admin \
  -e ADMIN_PASSWORD="$ADMIN_PASSWORD" \
  -e LOAD_STUDENT_PASS="$LOAD_STUDENT_PASS" \
  leetkob-load
```

### Baseline #1 Verbatim Output (`0f53300`, `WORKER_CONCURRENCY=1`)

```json
{
  "startedAt": "2026-12-19T01:52:26.611Z",
  "finishedAt": "2026-12-19T01:58:24.913Z",
  "baseUrl": "https://leetkob-hcmus26.malaysiawest.cloudapp.azure.com",
  "serverCommit": "0f533004f2e9979519b241209b59ee239cd73b8a",
  "classId": 2,
  "labId": 5,
  "students": 80,
  "dispatchDurationSec": 4.84,
  "accepted": 80,
  "reachedFinalJudgeResult": 80,
  "failed": 0,
  "failedByStatus": {},
  "retried429": 0,
  "server5xx": 0,
  "createdTwice": 0,
  "submitLatencyMs": {
    "p50": 169.56,
    "p95": 313.66,
    "p99": 343.75
  },
  "judgeTimeMs": {
    "p50": 236768.9,
    "p95": 333393.76,
    "p99": 353742.76
  },
  "queueDrainSec": 358.27,
  "submissionsReachedModel": 80,
  "modelCalls": 80,
  "modelCallsOk": 80,
  "modelCallsError": 0,
  "modelCallsTimeout": 0,
  "modelCallsCostCapped": 0,
  "modelCostUsd": 0.064389,
  "costCapUsd": 0.5
}
```

### Tuned #2 Verbatim Output (`770e9c0`, `WORKER_CONCURRENCY=4`)

```json
{
  "startedAt": "2026-12-19T02:12:22.048Z",
  "finishedAt": "2026-12-19T02:16:10.420Z",
  "baseUrl": "https://leetkob-hcmus26.malaysiawest.cloudapp.azure.com",
  "serverCommit": "770e9c04543b4a91cd9678fc70f720463685b159",
  "classId": 2,
  "labId": 6,
  "students": 80,
  "dispatchDurationSec": 5.06,
  "accepted": 80,
  "reachedFinalJudgeResult": 80,
  "failed": 0,
  "failedByStatus": {},
  "retried429": 0,
  "server5xx": 0,
  "createdTwice": 0,
  "submitLatencyMs": {
    "p50": 427.41,
    "p95": 1173.64,
    "p99": 1376.72
  },
  "judgeTimeMs": {
    "p50": 124144.53,
    "p95": 181939.33,
    "p99": 223795.68
  },
  "queueDrainSec": 228.34,
  "submissionsReachedModel": 80,
  "modelCalls": 80,
  "modelCallsOk": 78,
  "modelCallsError": 0,
  "modelCallsTimeout": 2,
  "modelCallsCostCapped": 0,
  "modelCostUsd": 0.026038,
  "costCapUsd": 0.5
}
```
