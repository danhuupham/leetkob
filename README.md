# LeeTKOB — C++ Lab Constraint Review, Sandbox Judge & Grade Publishing

**Course:** CSC13114 — Advanced Web Application Development · HK1 2026–2027  
**Team Members:**
- `20120450` — Phạm Hữu Đan
- `21120595` — Nguyễn Thành Vinh
- `23120256` — Trần Đại Hiệp

**LeeTKOB** helps teaching assistants (TAs) judge C++ lab submissions in an isolated sandbox and verify, with line-level evidence, that Accepted submissions satisfy the assignment's algorithmic and syntax constraints before marks are published (`FAQ-01`–`FAQ-14`).

### Milestone Index

| Milestone | Tag | Submission Index & Evidence |
|---|---|---|
| **`PA#2`** — Harness, Quality Gate & Endpoint Contract | [`pa2`](https://github.com/danhuupham/leetkob/tree/pa2) | [`PA2.md`](PA2.md) · [`docs/contract/publish.md`](docs/contract/publish.md) · [`docs/assessments/PA2-SELF_ASSESSMENT_REPORT.md`](docs/assessments/PA2-SELF_ASSESSMENT_REPORT.md) |
| **`PA#3`** — Prototype with the LLM Feature Running | [`pa3`](https://github.com/danhuupham/leetkob/tree/pa3) | [`PA3.md`](PA3.md) · [`eval/runs/pa3-dev/report.txt`](eval/runs/pa3-dev/report.txt) · [PA3 self-assessment](docs/assessments/PA3-SELF_ASSESSMENT_REPORT.md) |
| **`PA#4`** — Eval Gate, Guardrails, Human Gate & Red-Team | [`pa4`](https://github.com/danhuupham/leetkob/tree/pa4) | [`PA4.md`](PA4.md) · [`docs/plans/PA4-Plan.md`](docs/plans/PA4-Plan.md) · [`docs/assessments/PA4-SELF_ASSESSMENT_REPORT.md`](docs/assessments/PA4-SELF_ASSESSMENT_REPORT.md) |
| **`PA#5`** — Final Build, Observability & 80-User Load Test | [`pa5`](https://github.com/danhuupham/leetkob/tree/pa5) | [`PA5.md`](PA5.md) · [`load/RESULT.md`](load/RESULT.md) · [Post-Mortem](docs/postmortem/2026-12-17-worker-hol-blocking-and-silent-slo-breach.md) · [PA5 self-assessment](docs/assessments/PA5-SELF_ASSESSMENT_REPORT.md) |
| **`PA#6`** — Final Demo & Individual Oral | `main` *(demo Jan 7)* | [`SELF_ASSESSMENT_REPORT.pdf`](SELF_ASSESSMENT_REPORT.pdf) · [`PA6.md`](PA6.md) · [`docs/plans/PA6-Plan.md`](docs/plans/PA6-Plan.md) |

---

## 1. Quick Start (Fresh Clone to Green in < 2 Minutes)

**Prerequisites:** Node.js `>= 22.13.0` (built-in `node:sqlite` and `node:test`) and `npm`.

```bash
git clone https://github.com/danhuupham/leetkob.git
cd leetkob
cp .env.example .env
npm ci
npm run check
```

To also run the Playwright browser end-to-end test (`e2e/publish.spec.js`), install the Chromium browser binary once and run `npm run e2e`:

```bash
npx playwright install chromium        # On Ubuntu/Debian CI: npx playwright install --with-deps chromium
npm run e2e
```

To build the Vite React frontend and start the local server (`http://localhost:3007`):

```bash
npm run build
npm start
```

For Vite hot-module-reload frontend development (`http://localhost:5173` proxying `/api` to `:3007`):

```bash
npm start        # Terminal 1: HTTP API server (:3007)
npm run dev:web  # Terminal 2: Vite dev server (:5173)
```

## PA#3 Lab Submission Demo

Run the real migration, seed, and frontend build, then start the HTTP server and separate judge worker in two terminals:

```bash
npm run build
npm run migrate
npm run seed
npm start        # Terminal 1: HTTP server
npm run worker   # Terminal 2: separate durable judge worker
```

Open `http://localhost:3007`. Choose a seeded demo account from **Signed in as** (or paste a bearer token in **Custom token**):

- Student: `tok-stu3`
- TA: `tok-ta-b`
- Admin: `tok-admin`

Students load Lab 3, submit C++ source, and see live judged results (`queued` → `running` → `done`). TAs create labs, inspect the review queue (verdict, evidence lines, deduction), review flagged constraints, and publish after the deadline and all reviews are complete. Hidden test inputs and expected outputs are never included by `GET /api/labs/:labId`.

Run Docker deployment assets with:

```bash
docker build -t leetkob-app .
docker build -t leetkob-sandbox -f Dockerfile.sandbox .
LEETKOB_DATA_DIR=./data SESSION_SECRET=<random-secret> MODEL_API_KEY=<gemini-key> docker compose up --build
```

The app starts migrations automatically (`USER node`). SQLite is stored in `/data` (`leetkob-data` volume by default). In `compose.yaml`, the containerized `worker` service uses `profiles: ['container-worker']` so `docker compose up --build` starts only `app` by default (preventing Docker-less worker failures and job contention; Docker socket access is never mounted into containers per `M8`). For live Docker sandbox judging on a VPS, bind `./data` (`LEETKOB_DATA_DIR=./data`) for `app` and run the worker directly on the host with Docker installed:

```bash
DATABASE_URL=./data/leetkob.sqlite SANDBOX_IMAGE=leetkob-sandbox:latest MODEL_NAME=gemini-helium MODEL_API_KEY=<gemini-key> npm run worker
```

---

## 2. One Command for Every Check (Local & CI)

Every check runs with one documented command locally and in GitHub Actions (`.github/workflows/ci.yml`), using the **exact same commands**:

| Check | Command | Tool / Scope |
|---|---|---|
| **Install (strict lockfile)** | `npm ci` | Installs exact versions from `package-lock.json` |
| **Lint** | `npm run lint` | `oxlint --deny-warnings -D eqeqeq -D no-var -D prefer-const` across all `.ts`/`.tsx` sources & configs |
| **Auto-format** | `npm run format` | `prettier --write .` (Prettier 3; excludes `leetkob-eval/` and `*.md`) |
| **Format check** | `npm run format:check` | `prettier --check .` (Prettier 3) |
| **Type check** | `npm run typecheck` | `tsc --noEmit` (TypeScript 7 with `strict: true` across server, tests, and frontend) |
| **Unit tests** | `npm test` | `node --experimental-strip-types --test --test-reporter=spec "test/unit/**/*.test.ts"` |
| **Contract tests** | `npm run contract` | `node --experimental-strip-types --test --test-reporter=spec "test/contract/**/*.test.ts"` |
| **Sandbox attack tests** | `npm run test:sandbox` | `node --experimental-strip-types --test --test-reporter=spec "test/sandbox/**/*.test.ts"` (14 Docker `M1`–`M9` tests) |
| **Secret scan (tree + history)** | `npm run scan` | `node dist/cli/scan-secrets.js` (scans working tree & `git log -p --all`) |
| **Eval dataset SHA-256 check** | `npm run verify:eval` | `node dist/cli/verify-eval.js` (verifies byte-for-byte SHA-256 of `leetkob-eval/`) |
| **Test & CI gate integrity** | `npm run verify:gates` | `node dist/cli/verify-gates.js` (blocks `.skip`/`.only`/`fixme`, `\|\| true`, `continue-on-error: true`, `pull_request_target`) |
| **All synchronous gates** | `npm run check` | Runs `build:server` + `lint` + `format:check` + `typecheck` + `test` + `contract` + `scan` + `verify:eval` + `verify:gates` |
| **End-to-end browser gate** | `npm run e2e` | `playwright test` (`e2e/*.spec.ts` in Chromium; requires `npx playwright install chromium`) |

---

## 3. LLM Provider, Cost per Lab & Spending Cap

In accordance with the LeeTKOB Class Brief (§3 & §5) and `PA#2`–`PA#5` Rubrics:

- **Model Provider & Model Chain:** Google Gemini API (`MODEL_PROVIDER=gemini`), defaulting to `MODEL_NAME=gemini-helium` with automatic ordered failover (`MODEL_FALLBACK_MODELS=gemini-4-hydrogen,gemini-3.8-flash,gemini-3.6-flash,gemini-3.5-flash,gemini-3.5-flash-lite,gemini-3-flash-preview`; pricing: `$1.50 / 1M` input and `$7.50 / 1M` output for `gemini-helium` and `gemini-4-hydrogen`, `$0.75 / $3.75` for `gemini-3.8-flash`, `$0.50 / $3.00` for other Flash tiers, and `$0.10 / $0.40` for `gemini-3.5-flash-lite`), invoked exclusively from the backend server (`src/`).
- **Held-out model host:** Allow HTTPS to `generativelanguage.googleapis.com:443`. The live checker accepts `HTTPS_PROXY`. See the [container command](PA4.md#held-out-checker).
- **Measured Cost per Dataset (`--batch-size 4` vs. single-submission baseline):**
  - **Measured `PA#4` CI `eval-gate` (`PR #32` `46623670838`, `PR #33` `46783366019` & `PR #31` `46613932420`, `11` batched dev-set calls + `4` custom calls):** `PR #32` scored `0` wrongful, `100.0% (37/37)` dev + `100.0% (10/10)` custom, `0.0%` unsure (`$0.031816 USD`); `PR #33` scored `$0.033194 USD`; `PR #31` scored `$0.004050` dev + `$0.001641` custom = **`$0.005691 USD` total** (cost per CI run `$0.005691–$0.033194 USD`, down from `$0.039439` single-submission baseline at `4900c68`), well within the `$0.50/lab` cap.
  - **Measured `PA#3` single-submission dev-set baseline (`eval/runs/pa3-dev/`, `39/39` `ok` calls on `gemini-3-flash-preview`):** `38,522` input + `4,851` output tokens = **`$0.033814 USD`** (`~$0.069 USD` per 80-submission lab).
- **Offline Dataset Checker CLI & Container (`MODEL_OFF=1`, `--batch-size 4`):**
  ```bash
  # Local live run with problem-grouped CLI batching (default: --batch-size 4 --concurrency 1)
  npm run build:server
  node dist/cli/check-dataset.js --data leetkob-eval --out /tmp/preds.jsonl --delay-ms 1500

  # Local offline run (0 network sockets, hard rules only)
  MODEL_OFF=1 node dist/cli/check-dataset.js --data leetkob-eval --out /tmp/off.jsonl
  node leetkob-eval/eval.mjs --data leetkob-eval --predictions /tmp/off.jsonl

  # Containerized checker (--network none)
  docker build -f Dockerfile.checker -t leetkob-checker .
  docker run --rm --network none -e MODEL_OFF=1 -v "$PWD/leetkob-eval:/data:ro" leetkob-checker --data /data --out -
  ```
- **Per-Lab Application Cost Cap:** `MODEL_MAX_COST_USD_PER_LAB=0.50` (validated at startup by `src/config.js`; if a lab's cumulative token usage reaches `$0.50 USD`, remaining semantic checks fall back to verdict `unsure` with reason `cost-cap-exceeded` per `FAQ-09` so a TA reviews them manually).
- **Provider Hard Spending Cap:** The `MODEL_API_KEY` used for LeeTKOB has a **hard monthly spending cap of `$5.00 USD / month`** configured on the Google Cloud Billing / Google AI Studio project, with separate keys per environment (`development`, `CI`, `production`).
- **Zero Model Calls in Automated Tests:** Unit tests (`npm test`), contract tests (`npm run contract`), and e2e tests (`npm run e2e`) **never** call the live Gemini API and require no API key to pass on a fresh clone or in CI.

---

## 4. Team Workflow, Assistant Rules & Secrets

- **Team Workflow & Git Rules:** [`CONTRIBUTING.md`](CONTRIBUTING.md) defines per-member Git authorship (`<StudentID>@student.hcmus.edu.vn` for `PA#6`), one-part-per-PR TDD commit discipline, protected-path review rules, real-time `AI-LOG.md` logging, and production freeze protocols.
- **Assistant Rules File:** [`AGENTS.md`](AGENTS.md) defines our **Stack**, **Commands**, **Conventions & Team Workflow**, **Never** rules, and **Three-Tier Permissions** (`Allowed`, `Ask First`, `Never`).
- **Environment Template:** [`.env.example`](.env.example) documents all 18 configuration variables without secret values. `.env`, `marking.env`, and `ACCESS.md` are ignored by [`.gitignore`](.gitignore).
- **Startup Validation & Sandbox Isolation:** [`src/config.ts`](src/config.ts) validates all environment variables once at startup (`loadConfig()`, imported by [`src/server.ts`](src/server.ts) and [`src/app.ts`](src/app.ts)) and provides `getSandboxEnv()`, which strips `MODEL_API_KEY`, `SESSION_SECRET`, and all host environment variables before spawning the C++ judge sandbox.
- **Whole-History Secret Scanning & Gate Integrity:** `npm run scan` ([`src/cli/scan-secrets.ts`](src/cli/scan-secrets.ts)) scans both current files and `git log -p --all` in CI (`fetch-depth: 0`), while `npm run verify:gates` ([`src/cli/verify-gates.ts`](src/cli/verify-gates.ts)) blocks silenced tests or fail-open CI overrides.

---

## 5. Repository Structure

| Path | Purpose |
|---|---|
| [`PA2.md`](PA2.md) | `PA#2` submission index (protected `main`, blocked PR, green fix commit, deliberate contract break PR, `pa2` tag CI run) |
| [`CONTRIBUTING.md`](CONTRIBUTING.md) | Team collaboration rules: Git authorship, 1-part-per-PR TDD workflow, `CODEOWNERS`, oral-readiness gate, and deployment freeze |
| [`AGENTS.md`](AGENTS.md) | Concise assistant rules file (Stack, Commands, Conventions, Never, and 3-tier permissions) |
| [`.env.example`](.env.example) | Environment variable template (18 variables committed with empty secrets) |
| [`.github/workflows/ci.yml`](.github/workflows/ci.yml) | Required GitHub Actions workflows (`gates`, `e2e`, `sandbox`, and `eval-gate`) across PRs, `main`, and `pa*` tags |
| [`.github/CODEOWNERS`](.github/CODEOWNERS) | Code-owner review protection for `docs/contract/`, `test/`, `e2e/`, `leetkob-eval/`, `eval/`, `.github/`, and `AGENTS.md` |
| [`leetkob-eval/`](leetkob-eval/README.md) | Published read-only C++ dev set (`47` solutions, `102` pairs), `labels.jsonl`, and `eval.mjs` (locked with `-text` in `.gitattributes`) |
| [`docs/plans/`](docs/plans/MASTER-PLAN.md) | Agent-executable team plans (`MASTER-PLAN.md`, `SHARED-CONTRACTS.md`, `PA3-Plan.md`–`PA6-Plan.md`) |
| [`docs/reference/`](docs/reference/FAQ.md) | LeeTKOB Class Brief (`BRIEF.md`), Milestones (`MILESTONES.md`), Product Owners' FAQ (`FAQ.md`), and `PA#3`–`PA#6` rubrics (`rubrics/`) |
| [`docs/contract/publish.md`](docs/contract/publish.md) | Complete RFC 9457 API contract for `POST /api/labs/{labId}/publish` |
| [`docs/security/threat-model.md`](docs/security/threat-model.md) | LeeTKOB threat model across roles, sandbox, secrets, supply chain, and prompt injection |
| [`migrations/`](migrations/001_init.sql) | Sequential SQLite schema migrations (`001_init.sql`–`006_pa6_job_lease_token.sql`) applied via `npm run migrate` |
| [`src/app.ts`](src/app.ts) | Thin HTTP composition root wiring modular routes, static assets, and `500 internal` safety net |
| [`src/auth.ts`](src/auth.ts) | Password hashing (`scrypt`), session tokens, `class_staff` / `enrollments` ownership checks, and ID parsing |
| [`src/routes/`](src/routes/publish.ts) | Domain-scoped route handlers (`admin.ts`, `appeals.ts`, `auth.ts`, `events.ts`, `health.ts`, `labs.ts`, `me.ts`, `ops.ts`, `publish.ts`, `queue.ts`, `submissions.ts`) |
| [`src/worker.ts`](src/worker.ts) | Durable SQLite judge queue worker (`claimNextJob`, per-claim `lease_token` fencing, heartbeat, `maxAttempts` failure recovery, `reconcileLabReviewQueue`) |
| [`src/sandbox/runner.ts`](src/sandbox/runner.ts) | Hardened `--network none` C++17 Docker sandbox runner enforcing `M1`–`M9` |
| [`src/checker/`](src/checker/pipeline.ts) | Comment/PII sanitizer (`sanitize.ts`), C++17 AST hard rules (`hard-rules.ts`), `G1`–`G5` guardrails (`guardrails.ts`), Gemini client (`llm-client.ts`), and orchestrator (`pipeline.ts`) |
| [`src/cli/`](src/cli/check-dataset.ts) | Standalone CLI utilities (`check-dataset.ts`, `worker.ts`, `migrate.ts`, `seed.ts`, `create-user.ts`, `scan-secrets.ts`, `verify-eval.ts`, `verify-gates.ts`) |
| [`src/obs/`](src/obs/logger.ts) | Structured redacting logs (`logger.ts`), cross-queue traces (`tracer.ts`), metrics (`metrics.ts`), and persisted SLO alerts (`alerts.ts`) |
| [`src/grades.ts`](src/grades.ts) | Pure grading logic (`markFor` with `FAQ-11` deduplication, `computePublishedGrade`, `needsReview`, `selectPassSample`) |
| [`src/config.ts`](src/config.ts) | Startup config validation (`loadConfig`), fallback model chain (`gemini-helium` → `gemini-4-hydrogen`), and sandbox sanitizer (`getSandboxEnv`) |
| [`src/db.ts`](src/db.ts) | SQLite connection factory supporting persistent `WAL` (`busy_timeout` before WAL) and `:memory:` test fixtures (`migrate`, `seedDemoData`) |
| [`src/http.ts`](src/http.ts) | JSON / RFC 9457 `application/problem+json` helpers, route matcher (`matchRoute`), and safe static server (`serveStatic`) |
| [`src/server.ts`](src/server.ts) | HTTP server entrypoint using `config.databaseUrl` and graceful `SIGINT`/`SIGTERM` shutdown |
| [`frontend/src/`](frontend/src/App.tsx) | React 19 + Vite 8 Studio UI (Light/Dark theme, C++17 editor, `⌘K` palette, TA Review/Appeals, Admin Roster, read-only `/ops` dashboard) |
| [`Dockerfile`](Dockerfile) · [`Dockerfile.sandbox`](Dockerfile.sandbox) · [`Dockerfile.checker`](Dockerfile.checker) · [`compose.yaml`](compose.yaml) | Non-root container definitions and production Compose deployment (host-worker split for `M8`) |
| [`eval/`](eval/runs/pa3-dev/report.txt) | Team custom cases (`eval/custom-cases/`: `12` solutions / `24` pairs) and committed dev-set eval (`eval/runs/pa3-dev/`) |
| [`test/unit/`](test/unit/grades.test.ts) | Unit tests covering grading, hard rules, `G1`–`G5` guardrails, key rotation/failover/batching, CLI checker, observability, frontend helpers, and gate integrity |
| [`test/contract/`](test/contract/publish.contract.test.ts) | HTTP & worker contract tests (`publish`, `flow`, `queue`, `rejudge`, `human-gate`, `appeals`, `appeal-deductions`, `auth-admin`, `diff-sse`, `ops-and-idem`) |
| [`test/sandbox/`](test/sandbox/attacks.test.ts) | 14 Docker sandbox attack tests verifying minimums `M1`–`M9` |
| [`e2e/`](e2e/publish.spec.ts) | Playwright end-to-end tests (`publish.spec.ts`, `appeals-and-sse.spec.ts` including 0-reload SSE) |
| [`AI-LOG.md`](AI-LOG.md) | Detailed log of AI assistant usage, changes, rejections, and `Tool: none` tasks |
| [`SELF_ASSESSMENT_REPORT.pdf`](SELF_ASSESSMENT_REPORT.pdf) · [`SELF_ASSESSMENT_REPORT.md`](SELF_ASSESSMENT_REPORT.md) | PA#6 self-assessment report (PDF committed at repo root) with concrete evidence links |
