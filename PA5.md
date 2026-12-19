# PA#5 — Final Build, Running and Observed (`LeeTKOB`)

**Course:** CSC13114 — Advanced Web Application Development · CQ2023/3 · HK1 2026–2027  
**Team Members:**
- `20120450` — Phạm Hữu Đan
- `21120595` — Nguyễn Thành Vinh
- `23120256` — Trần Đại Hiệp

---

## 1. Required Submission Links & Deliverables

| Deliverable | Link / Evidence |
| --- | --- |
| **1. Public Repository** | [`https://github.com/danhuupham/leetkob`](https://github.com/danhuupham/leetkob) |
| **2. Live Public Deployment (HTTPS)** | [`https://leetkob-hcmus26.malaysiawest.cloudapp.azure.com`](https://leetkob-hcmus26.malaysiawest.cloudapp.azure.com) |
| **3. Version Endpoint & Footer SHA** | [`/api/version`](https://leetkob-hcmus26.malaysiawest.cloudapp.azure.com/api/version) (returns exact `pa5` Git SHA, also rendered in the web app footer) · [`/health`](https://leetkob-hcmus26.malaysiawest.cloudapp.azure.com/health) |
| **4. Tag `pa5` & CI Runs** | [`pa5`](https://github.com/danhuupham/leetkob/tree/pa5) · [`CI runs on pa5`](https://github.com/danhuupham/leetkob/actions?query=branch%3Apa5) |
| **5. Observability Dashboard (Read-Only)** | [`https://leetkob-hcmus26.malaysiawest.cloudapp.azure.com/ops`](https://leetkob-hcmus26.malaysiawest.cloudapp.azure.com/ops) (authenticate with `OPS_READONLY_TOKEN` from `ACCESS.md`; read-only APIs under `/api/ops/*`) |
| **6. Load Test Script & Results** | [`load/Dockerfile`](load/Dockerfile) · [`load/run.ts`](load/run.ts) · [`load/RESULT.md`](load/RESULT.md) (with mid-run `/ops` screenshots & before/after metrics) |
| **7. Incident Post-Mortem** | [`docs/postmortem/2026-12-17-worker-hol-blocking-and-silent-slo-breach.md`](docs/postmortem/2026-12-17-worker-hol-blocking-and-silent-slo-breach.md) |
| **8. Marking Credentials (`ACCESS.md`)** | Packaged inside the submission `.zip` at repo root; listed in [`.gitignore`](.gitignore) (`git ls-files ACCESS.md` is empty) |
| **9. Walkthrough Recording (`<= 10 min`)** | [Continuous 6-step Criterion 2 + `/ops` walkthrough (`3m46s`, Google Drive)](https://drive.google.com/file/d/1k_lnftfza0eXASb1idI48RNigvEM4XJl/view?usp=sharing) *(see Section 7 below)* |
| **10. Self-Assessment & AI Log** | [`SELF_ASSESSMENT_REPORT.md`](SELF_ASSESSMENT_REPORT.md) · [`AI-LOG.md`](AI-LOG.md) (Entries 21–24) |

---

## 2. Public Deployment, Configuration Map & Rollback (`Criterion 1`)

### Architecture
- **Host:** Azure VM (`malaysiawest`, `Standard_B2als_v2`, 2 vCPU, 3.8 GiB RAM, Ubuntu 24.04).
- **TLS / Reverse Proxy:** Caddy v2 (`/etc/caddy/Caddyfile`) terminates automatic Let's Encrypt HTTPS on `leetkob-hcmus26.malaysiawest.cloudapp.azure.com` and proxies to `127.0.0.1:3007` (flushing `text/event-stream` SSE chunks immediately alongside `X-Accel-Buffering: no`).
- **Web App Container:** `leetkob-app-1` via [`Dockerfile`](Dockerfile) + [`compose.yaml`](compose.yaml) (`node:22.13.0-bookworm-slim`, non-root `USER node`, `restart: unless-stopped`, baked `ARG APP_COMMIT`, SQLite mounted at `/data/leetkob.sqlite`).
- **Separate Host Judge Worker:** `leetkob-worker.service` (`/etc/systemd/system/leetkob-worker.service`) runs `node /home/azureuser/leetkob/dist/cli/worker.js` with `WORKER_CONCURRENCY=4` so the Docker sandbox runs on the host Docker daemon without ever mounting `docker.sock` inside the web container (`M8`).

### One-Command Deploy Procedure (On Azure VM)

```bash
cd ~/leetkob \
  && cp -a data/leetkob.sqlite "$HOME/backups/leetkob.sqlite.$(date -u +%Y%m%dT%H%M%SZ)" \
  && git fetch origin --tags && git checkout pa5 \
  && npm ci && npm run build \
  && DATABASE_URL=/home/azureuser/leetkob/data/leetkob.sqlite npm run migrate \
  && APP_COMMIT=$(git rev-parse HEAD) docker compose --env-file ~/leetkob-secrets.env up -d --build \
  && sudo systemctl restart leetkob-worker \
  && curl -fsS https://leetkob-hcmus26.malaysiawest.cloudapp.azure.com/api/version
```

### Where Each Environment's Configuration Lives

| Environment | Config Location | Notes |
| --- | --- | --- |
| **Local Development** | Local `.env` (gitignored; template in [`.env.example`](.env.example)), validated once at startup by [`src/config.ts`](src/config.ts) | Defaults to `DATABASE_URL=:memory:` with seeded demo accounts (`seedDemoData`) |
| **GitHub Actions CI** | `.github/workflows/ci.yml` + GitHub Actions Repository Secret `MODEL_API_KEY` | Unit/contract/e2e/sandbox run with `0` live model calls; `eval-gate` uses `secrets.MODEL_API_KEY` and fails closed on fork PRs |
| **Production (Azure VM)** | `/home/azureuser/leetkob-secrets.env` (`chmod 600`, outside repo), read by both `docker compose --env-file` and `EnvironmentFile=` in `/etc/systemd/system/leetkob-worker.service` | Holds `SESSION_SECRET`, `OPS_READONLY_TOKEN`, `MODEL_API_KEY`, `MODEL_NAME=gemini-4-hydrogen`, `MODEL_MAX_COST_USD_PER_LAB=0.50`, `MODEL_TIMEOUT_MS=90000`, `TRUST_PROXY=1`; never passed into the C++ sandbox (`getSandboxEnv()`) |

### Rollback Procedure to Previous Release

Every deployment snapshots SQLite into `~/backups/leetkob.sqlite.<UTC-timestamp>` before applying migrations. To roll back cleanly to a previous tag or commit (e.g., `pa4` or `770e9c0`):

```bash
PREV_REF="<previous-tag-or-sha>"   # e.g. 770e9c0 or pa4
BACKUP_FILE="<backup-path>"        # e.g. ~/backups/leetkob.sqlite.20261219T014959Z

cd ~/leetkob \
  && sudo systemctl stop leetkob-worker \
  && docker compose --env-file ~/leetkob-secrets.env stop app \
  && cp -a "$BACKUP_FILE" data/leetkob.sqlite \
  && rm -f data/leetkob.sqlite-wal data/leetkob.sqlite-shm \
  && git checkout "$PREV_REF" \
  && npm ci && npm run build \
  && APP_COMMIT=$(git rev-parse HEAD) docker compose --env-file ~/leetkob-secrets.env up -d --build \
  && sudo systemctl start leetkob-worker \
  && curl -fsS https://leetkob-hcmus26.malaysiawest.cloudapp.azure.com/api/version
```

---

## 3. Publishing, Appeals, Real-Time Results & Cited FAQ Decisions (`Criterion 2`)

- **Real-time judge updates without reload (`F3`):** `GET /api/submissions/:id/events` ([`src/routes/events.ts`](src/routes/events.ts)) streams `text/event-stream` (`Cache-Control: no-cache, no-transform`, `X-Accel-Buffering: no`) via authenticated `fetch` reader ([`frontend/src/api.ts`](frontend/src/api.ts) — bearer token stays in the `Authorization` header, never in URLs or logs), transitioning the student UI live from `1. Queued (PENDING)` → `2. Sandbox Judge` → `3. Done (AC/WA/TLE/MLE/RE/CE)` with `0` page reloads (verified by [`e2e/appeals-and-sse.spec.ts`](e2e/appeals-and-sse.spec.ts)).
- **Appeals & audit trail (`F9`, `A1`–`A3`, [`docs/contract/appeals.md`](docs/contract/appeals.md), [`src/routes/appeals.ts`](src/routes/appeals.ts)):**
  - Early appeal before publish (`A1`): refused with `409 not-published` (`https://leetkob.example/problems/not-published`).
  - Cross-student appeal (`A2`): refused with `404 not-found` (`https://leetkob.example/problems/not-found`).
  - Appeal decision (`A3`): `POST /api/appeals/:appealId/decision` requires `decision` (`"uphold"` / `"dismiss"`) and non-empty `reason`; records `decided_by`, `decided_at`, `decision_reason`, updates `manual_mark`, and writes an immutable `grade_adjustments` audit row (`actor`, `oldMark`, `newMark`, `reason`, `createdAt`) returned to both student and TA on `GET /api/submissions/:id`.

### Product Owners' FAQ Entries Cited ([`docs/reference/FAQ.md`](docs/reference/FAQ.md))

| FAQ Entry | Behavior Implemented in LeeTKOB |
| --- | --- |
| **`FAQ-01`** | Admin creates classes and assigns TAs/students (`POST /api/classes`, `POST /api/classes/:id/members`); TAs see only their classes (`404` for cross-class labs/queues); students see only their own submissions (`404` for others). |
| **`FAQ-02`** | Multiple submissions allowed before deadline; only the latest submission on or before `deadline_at` is counted for grading (`supersededSubmissions` shown read-only to TA); hidden test inputs/outputs are never sent to students. |
| **`FAQ-03`** | Late submissions after server UTC `deadline_at` are refused with `409 deadline-passed`. |
| **`FAQ-04`** | Accepted submissions start from `10`; non-`AC` submissions score `0` and skip constraint checking (TA may optionally adjust post-publish with a logged reason). |
| **`FAQ-05`** | Default limits: `g++ -std=c++17 -O2`, `10s` compile, `64 KB` max code, `1s` CPU (`1–5s`), `3×` wall kill, `256 MB` RAM (`64–512 MB`), `16` PIDs, `1 MB` output, enforced inside `--network none` sandbox. |
| **`FAQ-06`** | Lab page shows all constraints, deductions, and the mandatory notice explaining hard rules, stripped-code AI review, and TA approval before publishing. |
| **`FAQ-08`** | Before Publish, students see **zero** constraint verdicts, deductions, or marks. After Publish, students see final mark and confirmed deductions only — never overturned proposals, `unsure` flags, or `10%` pass-sample membership. |
| **`FAQ-09` & `FAQ-10`** | Queue holds every `violation`, every `unsure` (showing `unsureReason` + code), and server-drawn random `ceil(10%)` of counted `pass` verdicts (`crypto.randomInt`). Confirming a violation requires matching source-line evidence. |
| **`FAQ-11`** | `mark = max(0, 10 - sum(distinct confirmed deductions))` (each constraint deducted at most once per submission). |
| **`FAQ-12`** | Publish applies to the whole lab at once only after deadline has passed and `0` queued/running/failed jobs or pending reviews remain (`409 deadline-not-passed` / `409 reviews-pending`); Publish is idempotent and non-reversible, while TAs can adjust individual marks post-publish via `POST /api/submissions/:id/adjust-mark` with mandatory logged reason. |
| **`FAQ-13`** | Students appeal published counted submissions within **7 days** of `published_at` (`409 appeal-window-closed` after 7 days) with a required written explanation; TA upholds or dismisses with a required reason. |
| **`FAQ-14`** | **Students cannot reopen a rejected/dismissed appeal** (`409 appeal-already-exists` on duplicate student appeal; `409 appeal-already-decided` on re-deciding). Per `FAQ-14` + `FAQ-12`, **the TA can still update the student's mark after dismissing an appeal** via the **Adjust mark (FAQ-12 / FAQ-14)** action (`POST /api/submissions/:id/adjust-mark`), preserving full `who/when/why` history in `grade_adjustments`. |

---

## 4. Logs, Metrics, Traces, SLO & Fired Alert (`Criterion 3`)

- **Read-Only Dashboard:** [`https://leetkob-hcmus26.malaysiawest.cloudapp.azure.com/ops`](https://leetkob-hcmus26.malaysiawest.cloudapp.azure.com/ops) (enter `OPS_READONLY_TOKEN` from `ACCESS.md`).
- **Structured Redacting Logs (`src/obs/logger.ts`):** Every API, worker, and ops event emits JSON `{ ts, level, service, traceId, submissionId, method, path, status, durationMs, event, meta }` and persists to `request_logs`. Automatic redaction scrubs API keys (`AIza...`, `sk-...`), Bearer/session/legacy tokens, emails, prompts, raw model responses, and student PII. Live production audit across `10,001` logs and `13,231` spans confirmed **`0` leaks**.
  - **Find every log line by one submission ID:** Type the numeric submission ID in `/ops` or call `GET /api/ops/logs?submissionId=<id>`.
- **End-to-End Cross-Queue Trace (`src/obs/tracer.ts`, `src/worker.ts`, `src/cli/worker.ts`):**
  - Open by submission ID in `/ops` or call `GET /api/ops/submissions/<id>/trace`.
  - Spans share one `traceId`: `http.submit` (`api`) → `queue.wait` (`worker`) → `sandbox.run` (`worker`) → `checker.hard_rules` (`worker`) → `checker.llm_call` (`worker`, displaying `model`, `inputTokens`, `outputTokens`, `costUsd`, `status`, `providerRequestId`) → `db.store_verdicts` (`worker`).
- **Dashboard Metrics (`src/obs/metrics.ts`, `GET /api/ops/metrics`):** HTTP request rate (`req/m`) and `4xx`/`5xx` errors, API latency (`p50`/`p95`/`p99`), queue depth & oldest queued job age (`s`), judge completion latency (`p50`/`p95`/`p99`) + sandbox `p95`, model calls (total, `ok`, errors, timeouts, cost-capped, avg/p50/p95 latency), `unsure` verdict share (`%`), and per-lab model USD spend vs. `$0.50/lab` cap (`$5.00/mo` provider cap).

### Formal Service Level Objectives (SLOs) & Fired Alert Evidence

- **Primary SLO:** *95% of submissions reach a final judge result within 60 seconds (`judge-p95-latency <= 60,000 ms`, rolling 15m window), and the oldest queued job waits under 45 seconds (`queue-wait-age <= 45s`).*
- **Supporting SLOs:** Queue depth `<= 50` (`queue-backlog`), HTTP `5xx` error rate `<= 5%` (`high-5xx-rate`), API `p95 <= 5,000 ms` (`high-p95-latency`).
- **Alert Engine (`src/obs/alerts.ts`):** Evaluates every 10s in `server.ts` and `worker.ts` plus on live requests/completions, persisting `firing` / `resolved` transitions in `alert_events` (`GET /api/ops/alerts`) with matching unpruned `slo.alert.firing` / `slo.alert.resolved` rows in `request_logs`.
- **Verified Live Alert History (matching `request_logs` timestamps to the exact second):**
  - `2026-12-19 01:52:33 UTC` (`alert_events.id=1`): `queue-backlog` **firing** (`51 > 50`) → resolved `01:56:04 UTC` (`alert_events.id=4`, `request_logs.id=6546`).
  - `2026-12-19 01:53:17 UTC` (`alert_events.id=2`): `queue-wait-age` **firing** (`47.6s > 45s`) → resolved `01:58:27 UTC` (`alert_events.id=5`, `request_logs.id=8491`).
  - `2026-12-19 01:53:36 UTC` (`alert_events.id=3`): `judge-p95-latency` **firing** (`64.4s > 60s`).
  - `2026-12-19 02:12:29 UTC` (`alert_events.id=6`, `request_logs.id=8718`): `queue-backlog` **firing** → resolved `02:14:23 UTC` (`alert_events.id=10`, `request_logs.id=12225`).
  - `2026-12-19 02:13:12 UTC` (`alert_events.id=7`, `request_logs.id=10177`): `queue-wait-age` **firing** (`47.3s > 45s`) → resolved `02:15:33 UTC` (`alert_events.id=11`, `request_logs.id=13024`).
  - `2026-12-19 02:13:53 UTC` (`alert_events.id=9`, `request_logs.id=11489`): `judge-p95-latency` **firing** (`85.4s > 60s`).

---

## 5. Load Test Command & Summary (`Criterion 4`)

Full outputs, VM telemetry, saturation analysis, and mid-run dashboard screenshots are in **[`load/RESULT.md`](load/RESULT.md)**.

### Standalone Container Command (Zero Mounts, Network Only)

Export `ADMIN_PASSWORD` and `LOAD_STUDENT_PASS` from the untracked `ACCESS.md` first, then run:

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

- **Tuned Run (`770e9c0`, `WORKER_CONCURRENCY=4`, full `M1`–`M9` sandbox ON):** `80/80` distinct student submissions dispatched in `5.06s`, `80/80` reached final judge result in **`228.34s`** (`3m 48s`, well under `15m`), `0` failed, `0` `5xx`, `0` duplicates, `p50 = 124.14s` (`−47.6%` vs. baseline), `p95 = 181.94s` (`−45.4%` vs. baseline), `80` reached model (`78 ok`, `2` G3 `model-timeout` → `unsure`), measured cost **`$0.026038 USD`** (`5.2%` of `$0.50` cap).
- **Tuning Commit Made Because of Baseline #1:** [PR #40](https://github.com/danhuupham/leetkob/pull/40) (`8592985`) + SQLite WAL startup lock fix [PR #41](https://github.com/danhuupham/leetkob/pull/41) (`9f8306d`).

---

## 6. Incident Post-Mortem (`Criterion 5`)

Read the full 7-section post-mortem of our real December 17 production worker stall and silent SLO breach:  
→ **[`docs/postmortem/2026-12-17-worker-hol-blocking-and-silent-slo-breach.md`](docs/postmortem/2026-12-17-worker-hol-blocking-and-silent-slo-breach.md)**

---

## 7. Walkthrough Recording (`<= 10 min`, Criterion 2 Fallback)

- **Recording URL:** https://drive.google.com/file/d/1k_lnftfza0eXASb1idI48RNigvEM4XJl/view?usp=sharing *(Continuous `3m46s` screen recording of all 6 steps of Criterion 2 plus read-only `/ops` trace lookup on `https://leetkob-hcmus26.malaysiawest.cloudapp.azure.com`, recorded on tagged `pa5` build `d86ac91` immediately prior to inserting this link into `PA5.md`)*
- **Steps Covered:**
  1. TA (`ta_a`) creates a Class 1 lab with tests, hard-rule `C1`, semantic `C2`, and deductions.
  2. Student 1 (`stu1`) submits compliant merge sort; Student 2 (`stu2`) submits violation; both watch judge status transition live without reload; `stu2` early appeal refused (`409 not-published`).
  3. TA reviews queue items and presses **Publish grades**.
  4. Both students view published marks and deductions (`FAQ-08`).
  5. Student 2 appeals; TA dismisses with reason (visible to `stu2`), student cannot reopen (`FAQ-14`, `409 appeal-already-exists`), and TA adjusts mark via **Adjust mark (FAQ-12 / FAQ-14)** recording who/when/why.
  6. Student 1 attempts to appeal Student 2's submission → refused (`404 not-found`).
