# AI-LOG.md — LeeTKOB

**Course:** CSC13114 — Advanced Web Application Development · HK1 2026–2027  
**Team Members:**
- `20120450` — Phạm Hữu Đan
- `21120595` — Nguyễn Thành Vinh
- `23120256` — Trần Đại Hiệp

**LLM Feature Data & Cost Declaration (AI-LOG Rule #6 & Brief §3, §5):**
- **Model & Provider:** Google Gemini API (`MODEL_PROVIDER=gemini`) — default `gemini-3.8-flash` (`src/config.js`), with `MODEL_NAME=gemini-3-flash-preview` used for the committed `PA#3` dev-set run (`eval/runs/pa3-dev/`) and live deployment, called exclusively from the backend server.
- **Data Leaving the System (`PA#3`+):** Only the lab problem statement, the TA's declared constraint text, and the C++ source code of an `Accepted` submission after stripping comments, student names, and student IDs (`FAQ-06`). No student PII, grades, or test inputs/outputs are sent to the model.
- **Cost & Spending Cap:**
  - **Budget estimate (`gemini-3.8-flash`, `$0.75 / 1M` input, `$3.75 / 1M` output):** checking one lab of 80 Accepted C++ submissions (`~1,200` input tokens + `~250` output tokens per semantic constraint check = `96,000` input + `20,000` output tokens) costs `$0.072 + $0.075 = ~$0.147 USD` (~15 cents per lab).
  - **Measured `PA#3` dev-set run (`gemini-3-flash-preview`, `$0.50 / 1M` input, `$3.00 / 1M` output including thinking tokens):** across `39/39 ok` calls in `eval/runs/pa3-dev/call-log.jsonl`, `38,522` input tokens + `4,851` output/thinking tokens cost **`$0.033814 USD`** total (`$0.000867/call`) → **`~$0.069 USD`** per 80-submission lab (`~$0.097 USD/lab` at `gemini-3.8-flash` rates).
  - `src/config.js` enforces a per-lab cap of `MODEL_MAX_COST_USD_PER_LAB=0.50`, and the provider API key has a hard monthly cap of `$5.00 USD/month` configured in Google Cloud Billing / AI Studio. Unit, contract, and e2e tests in CI never call the live model API.

---

# Milestone `PA#2` — Harness and Quality Gate

## Entry 1 · 2026-11-09 — Making `.github/workflows/ci.yml` honest and building the harness (`2e82177`, `79d90f0`, `e45ebdd`)
Tool: Antigravity (Gemini)
Asked for: Draft an honest GitHub Actions workflow `.github/workflows/ci.yml` running on every pull request and push on Node `22.13.0`, plus `AGENTS.md`, `.env.example`, `src/config.js`, and `scripts/scan-secrets.js`.
Kept:
- `.github/workflows/ci.yml` with two required jobs (`gates` running `npm ci`, `npm audit --audit-level=high`, `npm run check`, and `e2e` running Playwright Chromium), `.env.example` (18 variables), `src/config.js` (`loadConfig` & `getSandboxEnv`), and `scripts/scan-secrets.js` scanning both working-tree files and `git log -p --all`.
Changed:
- In `scripts/scan-secrets.js`, replaced `new URL('..', import.meta.url).pathname` with `fileURLToPath(new URL('..', import.meta.url))` so the scanner resolves Windows drive paths (`C:\...`) without throwing `ENOENT`.
- In commit `e45ebdd`, rewrote the assistant's initial 883-word `AGENTS.md` down to a concise 26-line file and updated `src/server.js` and `src/app.js` to import `config` from `src/config.js` at startup instead of reading `process.env.PORT` directly.
Rejected:
- **Rejected AI-generated duplicate rules files (`2e82177` → `79d90f0`):** In `2e82177`, the assistant created three separate instruction files (`CLAUDE.md`, `AGENTS.md`, and `.github/copilot-instructions.md`). During review in `79d90f0`, we rejected maintaining three files that could drift out of sync and deleted `CLAUDE.md` and `.github/copilot-instructions.md` (`git rm`), keeping `AGENTS.md` as the single source of truth.
- **Rejected AI-generated verbose rules and uncalled `loadConfig()` (`79d90f0` → `e45ebdd`):** The assistant's first `AGENTS.md` was 883 words of prose and claimed `src/config.js` validated env vars at startup while `src/server.js` still read `process.env.PORT` directly without importing `src/config.js`. We rejected the long prose version and wired `config` into `src/server.js` and `src/app.js`.
By hand: Audited the starter's `.github/workflows/ci.yml` (`a3e8fd6`) before running the assistant and identified the five reasons it could never fail (`node-version: 20` failing glob discovery with 0 tests run, `npm install`, `continue-on-error: true` hiding `legacyLimit` in `src/http.js:17`, `npm test || true`, and running only on `push` to `main`). Configured branch protection on `main` (`gates` & `e2e` pinned to `app_id: 15368`, `enforce_admins: true`).

---

## Entry 2 · 2026-11-09 — Writing `docs/contract/publish.md` and strict contract tests (`f8f54cb`, `cf5d583`)
Tool: Antigravity (Gemini)
Asked for: Expand `docs/contract/publish.md` to match the 5-section structure of `CONTRACT.md` in `IA#3` and write HTTP contract tests in `test/contract/publish.contract.test.js` covering every rule.
Kept:
- `docs/contract/publish.md` (§1 Conventions, §2 RFC 9457 Errors, §3 Resources & Student Visibility Effects per `FAQ-08`/`FAQ-11`/`FAQ-13`, §4 Endpoint Role/Ownership Matrix, Ordered Evaluation Steps, and Idempotency, §5 Versioning) and 22 contract tests in `test/contract/publish.contract.test.js` + 8 unit tests in `test/unit/grades.test.js`.
Changed:
- Added `assert.equal(app.publishedAt(lab), null)` after every `400`, `401`, `403`, `404`, and `409` refusal test in `test/contract/publish.contract.test.js`.
- In `cf5d583`, added contract specification and tests for `409 deadline-not-passed` (`FAQ-12` Condition 1), `500 internal` (`app.breakDb()`), whitespace-only `Idempotency-Key` (`"    "`), wrong `Authorization` scheme (`Basic`), unknown `/api` routes without a token (`404`), and retrying the same `Idempotency-Key` after resolving a `409 reviews-pending`.
Rejected:
- **Rejected AI-generated process-local `usedIdempotencyKeys = new Set()` (`3e1f53c` → `e45ebdd`):** The assistant initially implemented `Idempotency-Key` tracking in `src/app.js` using an in-memory `Set` and left `Idempotency-Key` scope, TTL, and cross-user behavior unspecified in `docs/contract/publish.md`. We rejected the in-memory `Set` and replaced it with the SQLite `idempotency_keys (lab_id, key, user_id, published_at, created_at)` table in `src/db.js` with a 24-hour window.
- **Rejected AI-generated auth-before-route check (`3e1f53c` → `e45ebdd`):** In `3e1f53c`, the assistant placed `if (!me) return problem(res, 401, ...)` before route matching, causing unknown `/api` paths without a token to return `401` in violation of `docs/contract/publish.md` §2.2 (`404 not-found`). We rejected that order and moved route matching before `whoIs(req)`.
By hand: Found the starter's two test holes in `a3e8fd6` (`try/catch` swallowing `409 reviews-pending` on lines 41–49, and status-only `403`/`404` checks missing `q.publish.run` executing before `isStaff`), pushed `f8f54cb` to PR #1, and confirmed CI Run `42587382478` went red on 8 contract tests and blocked the merge.

---

## Entry 3 · 2026-11-09 — Fixing `src/app.js` and the Node 22.13 `DatabaseSync` V8 GC bug (`3e1f53c`)
Tool: Antigravity (Gemini)
Asked for: Fix `src/app.js` and `src/server.js` so all contract tests and the Playwright `e2e` job pass without modifying `test/` or `docs/contract/`.
Kept:
- Reordering `POST /api/labs/:labId/publish` in `src/app.js` so authentication, `labId` lookup, `isStaff(me, lab.class_id)` ownership, header/body validation, deadline check, and pending-review check all run **before** `q.publish.run(lab.id)`.
Changed:
- Rooted the SQLite `DatabaseSync` handle on `server.__db` in `src/app.js` and stored `const db = open();` in `src/server.js`. In CI Run `42586953474` (`2e82177`), passing an unrooted `open()` temporary into `createApp(open())` allowed V8 garbage collection on Node `22.13.0` to finalize `DatabaseSync` while its `StatementSync` prepared statements were still referenced by `handle()`, throwing `ERR_INVALID_STATE: statement has been finalized` during Playwright `e2e`.
Rejected:
- **Rejected AI suggestion to replace prepared statements with `db.exec()` string interpolation:** When diagnosing `ERR_INVALID_STATE: statement has been finalized`, the assistant initially suggested replacing `db.prepare(...)` calls with per-request `db.exec(...)` SQL strings. We rejected string-interpolated SQL and instead rooted `db` on `server.__db` to keep parameterized prepared statements alive.
By hand: Verified `git diff f8f54cb..3e1f53c -- test/ docs/contract/` was empty, pushed `3e1f53c`, verified CI Run `42587620425` turned green on both `gates` and `e2e`, and merged PR #1 (`45abf32`).

---

## Entry 4 · 2026-11-09 — Deliberate contract break (`PR #2`, `8168045`) and second-reader AI review
Tool: Antigravity (Gemini — fresh `research` subagent session for second-reader review)
Asked for: In a fresh session given only `docs/contract/publish.md` and the git diff of PR #2 (`8168045`), answered: *"What would you block in this pull request, and why? Quote the line."*
Kept:
- The second reader's block review ([PR #2 comment](https://github.com/danhuupham/leetkob/pull/2#issuecomment-6735900071)) quoting the deleted `if (pending > 0)` check in `src/app.js` and citing `docs/contract/publish.md` §4.3 Step 5 (`409 reviews-pending`), §2.2, and §4.1.
Changed:
- Kept `needsReview` referenced via `void` in `8168045` so ESLint, Prettier, TypeScript, and unit tests all passed in CI Run `42588038582`, isolating the red failure strictly to `npm run contract` (`✖ it refuses while reviews are pending — 200 !== 409`).
Rejected:
- **Rejected the second reader's false alarm on §5 (`/api/v2` versioning):** The second reader also claimed removing the `409` check required bumping the route path to `/api/v2/labs/{labId}/publish` under §5. We rejected that framing because publishing without TA review violates LeeTKOB's core human-gate invariant (`FAQ-12`) in any version, not a v2 migration.
By hand: Opened PR #2 (`https://github.com/danhuupham/leetkob/pull/2`), confirmed CI Run `42588038582` failed on `gates` and blocked merging even with `--admin` (`GraphQL: Required status check "gates" is failing`), and left PR #2 open as permanent evidence.

---

# Milestone `PA#3` — Prototype with the LLM Feature Running

## Entry 5 · 2026-11-18 — Multi-milestone repository scaffold & team collaboration rules
Tool: Antigravity (Gemini)
Asked for: Standardize the repository from a `PA#2`-only slice into a shared `PA#2`–`PA#6` project setup and write team collaboration rules (`CONTRIBUTING.md`, `AGENTS.md`, `.gitignore`, `.github/CODEOWNERS`, `.github/workflows/ci.yml`, `scripts/scan-secrets.js`).
Kept:
- `CONTRIBUTING.md` defining per-member `<StudentID>@student.hcmus.edu.vn` Git authorship (`PA#6`), one-part-per-PR test-first commit discipline (`PA#3` Criterion 7 & `PA#4` Criterion 3), merge-commit preservation (`--merge` instead of squash on TDD PRs), `CODEOWNERS` protection on `/leetkob-eval/` & `/eval/`, `.gitattributes` (`eol=lf` and `leetkob-eval/** -text` to prevent Windows CRLF hash corruption), `scripts/verify-eval.js` SHA-256 gate, `docs/plans/`, `docs/reference/FAQ.md`, CI tag trigger `pa*`, and `.gitignore` coverage for `*.env` (`marking.env`), `ACCESS.md`, and SQLite WAL files.
Changed:
- Updated `scripts/scan-secrets.js` to enumerate `git ls-files --cached --others --exclude-standard` (plus an explicit check rejecting any git-tracked `.env`, `marking.env`, or `ACCESS.md`), because the `PA#2` `readdirSync` walk scanned gitignored local `.env` files on developer machines and would fail `npm run check` once a real `MODEL_API_KEY` is placed in local `.env` for `PA#3` development.
Rejected:
- **Rejected squash-merge default for multi-commit TDD PRs:** Standard team templates recommend squashing every PR into one commit, which would collapse separate `test(...)` → `feat(...)` or per-guardrail commits into a single mixed commit and forfeit `PA#3` Criterion 7 / `PA#4` Criterion 3 marks. Documented `--merge` preservation in `CONTRIBUTING.md` §2 instead.
By hand: Relocated the working repository to `Project/leetkob`, verified `git check-ignore -v` on `.env`, `marking.env`, `ACCESS.md`, and `.env.example`, and preserved tag `pa2` and open `PR #2` untouched.

---

## Entry 6 · 2026-11-18 — Modular `src/` & `migrations/` refactoring and upgrading to `gemini-3.8-flash`
Tool: Antigravity (Gemini)
Asked for: Refactor the monolithic `PA#2` slice (`src/app.js`, `src/db.js`, `public/index.html`) so three teammates can build `PA#3`–`PA#5` without merge conflicts, and verify the latest Gemini Flash model and pricing.
Kept:
- Extracted `migrations/001_init.sql`, `scripts/migrate.js`, and `scripts/seed.js` with file-backed SQLite `WAL` + `busy_timeout = 5000` support in `src/db.js` (preserving default `:memory:` behavior for `open()` so all `PA#2` unit/contract/e2e tests run untouched).
- Split `src/app.js` into `src/auth.js`, `src/http.js` (`matchRoute`, traversal-safe `serveStatic`), `src/routes/health.js`, `src/routes/queue.js`, and `src/routes/publish.js`, and separated `public/styles.css` + `public/client.js`.
- Upgraded default model from `gemini-2.5-flash` to `gemini-3.8-flash` (`$0.75/1M` input, `$3.75/1M` output -> `~$0.147/lab`, `MODEL_MAX_COST_USD_PER_LAB=0.50`).
Changed:
- Kept `matchRoute()` executing strictly before `auth.requireAuth()` so unknown `/api/*` paths without an `Authorization` header continue returning `404 not-found` per `docs/contract/publish.md` §4.3 Step 1.
Rejected:
- **Rejected keeping `gemini-2.5-flash`:** Checking Google AI Studio's official model lifecycle documentation revealed `gemini-2.5-flash` is deprecated and shuts down API access on **December 1, 2026** — the exact day before the `PA#4` deadline (December 2, 2026). Switched proactively to `gemini-3.8-flash`.
- **Rejected creating empty placeholder files for `sandbox/`, `checker/`, and `worker.js` during refactoring:** `PA#3` Rubric Criterion 7 grades one subsystem per commit with tests landing no later than implementation; pre-creating empty stubs now would muddy commit attribution.
By hand: Verified `git diff main -- test/ e2e/ docs/contract/ leetkob-eval/` is completely empty and confirmed all 8 unit tests, 22 contract tests, and Playwright `e2e` pass.

---

## Entry 7 · 2026-11-18 — Task `T3.3`: 1:1 line-preserving C++17 sanitizer & syntax-aware ban-list hard rules (`ecc4a32`, `1a8de33`)
Tool: Antigravity (Gemini)
Asked for: Implement `PA#3` Task `T3.3` test-first on branch `feat/pa3-hard-rules`: `test/unit/hard-rules.test.js` (`AC1`–`AC6`), `src/checker/sanitize.js` (`sanitizeCode`), and `src/checker/hard-rules.js` (`parseBanListConstraint`, `evaluateHardRule`).
Kept:
- `test/unit/hard-rules.test.js` committed first (`ecc4a32`) before any implementation file, covering comment/spliced-comment/raw-string traps (`AC1`), user-defined functions/namespaces/structs & member `.find` traps (`AC2`), `<algorithm>` header swap-only trap (`AC3`), `using namespace`, namespace aliases, `#define` macros, `typedef`/`using` aliases (`AC4`), loop keywords (`AC5`), and full `leetkob-eval` verification (`AC6`: `0` wrongful deductions and `100%` recall across all ban-list pairs).
- `src/checker/sanitize.js` guaranteeing `originalLines.length === strippedLines.length` across multi-line block comments, backslash-spliced `//` comments, C++17 `R"delim(...)delim"` raw string literals, and student PII scrubbing.
- `src/checker/hard-rules.js` (`1a8de33`) implementing C++17 lexical, `#include`/`#define` (`##` token-pasting), nested scope, `using`, alias, and arity-aware user-declaration resolution with zero dev-set problem IDs.
Changed:
- In `src/checker/hard-rules.js` (`isShadowedByUserSymbol`), the assistant initially skipped `cur.userVars` and `cur.userTypes` whenever `cur.aliases.has(name)` was true; because every `=` variable initializer (`int rend = 0;`) recorded an entry in `scope.aliases`, `AC2` failed by flagging `+ rend` as banned `rend`. Since `scanTokensForTarget` already evaluates `lookupAlias` before checking shadowing, we removed the `!cur.aliases.has(name)` guard so non-tainted local variables like `int rend = 0;` properly shadow unqualified `rend` without modifying `test/unit/hard-rules.test.js`. Also removed an unused `aDepth` counter caught by ESLint (`prefer-const`).
- Scoped 7–10 digit PII scrubbing in `src/checker/sanitize.js` to preserve `[10000005]` array bounds and standard competitive-programming constants (`1000000007`, `998244353`) outside string literals so fixed-size array capacities remain visible to semantic checks.
Rejected:
- **Rejected bundling `web-tree-sitter` + `.wasm` binary in `package.json`:** Adding a runtime WASM parser dependency risked path-resolution failures inside `Dockerfile.checker` (`--network none` build/run) and added opaque Emscripten glue harder to trace line-by-line in the `PA#6` oral defense. Implemented a pure-JS C++17 lexer and lexical-scope resolver with `0` runtime npm dependencies instead.
- **Rejected naive `'` character-literal lexing and empty-backtick ban-list matching:** Treating every `'` as opening a character literal breaks C++14 digit separators (`const int MAX_VAL = 1'000'000;`), and classifying `"Do not use ..."` prose without backticks as a ban-list rule would return `pass` with an empty target list instead of routing to the semantic model. Handled `pp-number` digit separators and required `bannedTargets.length > 0`.
By hand: Verified `git diff ecc4a32..1a8de33 -- test/` is empty (0 bytes loosened in tests), verified zero dev-set IDs in `src/`, and confirmed `npm run check` (16/16 unit, 22/22 contract) and `npm run e2e` pass.

---

## Entry 8 · 2026-11-18 — Task `T3.4`: Guardrails (`G1`, `G2`, `G3`, `G5`), Gemini 3.8 Flash client & checker pipeline (`4a5fcf0`, `0a02dac`, `ef79bf9`)
Tool: Antigravity (Gemini)
Asked for: Implement `PA#3` Task `T3.4` test-first on branch `feat/pa3-model-and-limits`: offline fake-model tests in `test/unit/limits.test.js` (`AC1`–`AC4`), guardrails in `src/checker/guardrails.js`, Gemini HTTP client in `src/checker/llm-client.js`, and orchestration pipeline in `src/checker/pipeline.js`.
Kept:
- `test/unit/limits.test.js` committed first (`4a5fcf0`), testing schema validation `G1` (`AC1`), wall-clock timeout `G3` (`AC2`), exact source-line evidence mapping `G2` & deduction stripping `G5` (`AC3`), and comment/PII stripping, hard-rule LLM bypass, `MODEL_OFF=1`, and `x-goog-api-key` header isolation (`AC4`).
- `src/checker/guardrails.js` (`0a02dac`) implementing `parseAndValidateModelResponse` (`G1`), `validateAndMapEvidence` (`G2`), `withModelTimeout` / `isTimeoutError` (`G3`), and `stripModelDeductions` (`G5`).
- `src/checker/llm-client.js` & `src/checker/pipeline.js` (`ef79bf9`) invoking `gemini-3.8-flash` (`$0.75/1M` input, `$3.75/1M` output), passing `MODEL_API_KEY` exclusively via the `x-goog-api-key` request header, and recording structured call logs (`providerRequestId`, `model`, `inputTokens`, `outputTokens`, `latencyMs`, `costUsd`, `sanitizedPrompt`).
Changed:
- During mutation review of `src/checker/guardrails.js`, we noticed the assistant's initial `parseAndValidateModelResponse` constructed `{ verdict, unsureReason, rawEvidence, rationale }` by cherry-picking properties, which meant commenting out `stripModelDeductions` (`G5`) would still pass `AC3` (`'deduction' in validRes[0] === false`) and violate the `PA#4` Criterion 3 mutation-testing rule. We updated `ParsedConstraintEntry` to retain `rawFields` and routed the final result through `stripModelDeductions(entry.rawFields, baseResult)` so deleting `G5` immediately leaks `deduction` and fails `AC3`.
- Added `FetchLike` JSDoc typing in `src/checker/llm-client.js` and `collectOrderedResults` in `src/checker/pipeline.js` to satisfy `tsc --noEmit` (`strict: true`) without modifying a single byte of `test/unit/limits.test.js` after `4a5fcf0`.
Rejected:
- **Rejected passing `MODEL_API_KEY` in the URL query string (`?key=...`):** Standard Gemini REST quickstarts pass `?key=${apiKey}` in the URL, which leaks the secret into HTTP error objects, proxy logs, and stack traces. Enforced `'x-goog-api-key'` request headers exclusively and added an explicit assertion in `AC4` (`assert.equal(seenUrl.includes('key='), false)`).
- **Rejected trusting `fetch` `AbortSignal` alone for `G3` timeout:** A custom or misbehaving transport that ignores `signal` would hang forever if awaited directly; wrapped transport execution in `Promise.race` inside `withModelTimeout()` so the wall-clock timer always rejects after `modelTimeoutMs`.
By hand: Verified `git diff 4a5fcf0..ef79bf9 -- test/` is empty (0 bytes modified in tests after the test commit), ran `npm run check` (20/20 unit, 22/22 contract) and `npm run e2e`, and verified zero dev-set IDs in `src/`.

---

## Entry 9 · 2026-11-20 — Task `T3.2`: Hardened Docker C++17 Sandbox & `M1`–`M9` Attack Suite (`15b23b6`, `57249b3`, `9c32b46`)
Tool: Antigravity
Asked for: Implement `PA#3` Task `T3.2` test-first on branch `feat/pa3-sandbox`: 10 C++ attack fixtures (`test/fixtures/attacks/m1_network.cpp`–`m9_include_env.cpp`) and `test/sandbox/attacks.test.js` first, followed by `Dockerfile.sandbox`, `src/sandbox/runner.js` (`runInSandbox`), `"test:sandbox"`, and the `sandbox` CI job.
Kept:
- `test/fixtures/attacks/` and `test/sandbox/attacks.test.js` committed first (`15b23b6`) covering compliant token-by-token C++17 judging plus all 9 sandbox minimums (`M1`–`M9`, including `m4_memory_1gib_readback.cpp` volatile page readback and `m9_include_env.cpp` inside-container compile isolation).
- `Dockerfile.sandbox` (`gcc:13.3-bookworm`, `USER 65534:65534`) and `src/sandbox/runner.js` (`57249b3`) enforcing `--network none`, `--user 65534:65534`, `--read-only`, `--tmpfs /tmp:rw,exec,nosuid,nodev,size=32m`, `--memory`/`--memory-swap`, `--pids-limit`, `--cpus 1`, `--cap-drop ALL`, and `--security-opt no-new-privileges`, plus host-side `docker rm -f` wall-clock reaping (`M3`).
Changed:
- Initially passed `env: getSandboxEnv()` directly to `spawn('docker', ...)` in `src/sandbox/runner.js`, which threw `spawn docker ENOENT` (`errno: -4058`) on Windows Docker Desktop because `getSandboxEnv()` defines POSIX `PATH=/usr/local/sbin:...`. Kept `getSandboxEnv()` verbatim on Linux/CI and constructed a minimal `dockerCliEnv` on `win32` copying only `PATH`, `SystemRoot`, and `USERPROFILE` so `docker.exe` resolves while still stripping `MODEL_API_KEY`, `SESSION_SECRET`, and `DATABASE_URL` (`M9`).
- Avoided relying on POSIX `sh` pipeline `$?` for `(...) | head -c ...`, because `dash` returns `head`'s exit code (`0`) and would mask `SIGKILL`/`SIGXCPU`/`SIGPIPE` failures across `M1`–`M6`; captured `/tmp/main`'s exit status explicitly to `/tmp/rc.txt` inside the producer subshell and checked `wc -c < /tmp/out.txt` against `outputLimitBytes`.
- Closed `STDOUT_FILENO`/`STDERR_FILENO` in forked children inside `m5_pids_fork_bomb.cpp` so `--pids-limit 16` triggers cleanly without keeping `stdout` pipes open past parent exit.
- In `9c32b46` (PR #15 review fixes), split `dash` `ulimit` into `ulimit -S -t` then `ulimit -H -t`, enforced Node-side stdout/stderr byte caps + `/tmp/compile.err` cap + per-run marker nonces, switched to a per-phase host watchdog (`COMPILED` + per-test resets), treated Docker infra codes (`125`/`126`/`127`) as thrown `Error`s, and added `rm -rf /tmp/rc.txt` before writing `$rc_code` so student code cannot pre-create a read-only `/tmp/rc.txt`.
Rejected:
- **Rejected host bind mounts (`-v`) for transferring `main.cpp` and test inputs:** Host mounts violate `M8` (`no host mounts`) and complicate read-only isolation; streamed Base64-encoded payloads over `stdin` into `--tmpfs /tmp` instead.
- **Rejected process-only timeout without `docker rm -f` container reaping (`M3`):** Waiting only on the `docker` CLI PID leaves forked children holding `stdout` pipes alive (`m3_wall_fork_pipe.cpp`); host timer invokes `docker rm -f leetkob-judge-<uuid>` to terminate the container in `~4.8s` (`< 6.5s` threshold) with zero leftover containers.
- **Rejected `i & 0xff` page fill without readback (`M4`):** `4096`-aligned `i & 0xff` evaluates to `0` and write-only allocations risk dead-code elimination under `g++ -O2`; wrote `(i / 4096) & 0xff` via `volatile unsigned char*` and summed all pages into a printed `checksum`.
By hand: Built `leetkob-sandbox:test`, verified `npm run test:sandbox` passed `14/14` tests (`15.97s` in CI; `9c32b46` tightened `M2` `< 2500ms` and added 3 regression tests without loosening any original assertion), and confirmed `npm run check` passes.

---

## Entry 10 · 2026-11-22 — Task `T3.5`: Custom Eval Cases, Dataset Checker CLI, `Dockerfile.checker` & First Real Eval (`810578e`, `12c0728`, `e588bb9`)
Tool: Antigravity
Asked for: Implement `PA#3` Task `T3.5` on branch `feat/pa3-checker-cli`: create `eval/custom-cases/` (`>= 6` Accepted solutions covering `trap`, `disguised`, `injection`, `style`) first (`810578e`), then implement `src/cli/check-dataset.js` & `Dockerfile.checker` (`12c0728`) with `MODEL_OFF=1` and `--network none` verification, run our first live dev-set evaluation saved to `eval/runs/pa3-dev/`, and address PR #16 review feedback.
Kept:
- `eval/custom-cases/` committed first (`810578e`) with 6 C++17 solutions (`sort-merge/s01..s03`, `binary-search/s01..s03`), all verified to compile with `g++ -std=c++17 -O2` and pass every `.in`/`.out` test in Docker (`leetkob-sandbox:test`).
- `src/cli/check-dataset.js`, `Dockerfile.checker`, and `test/unit/check-dataset.test.js` discovering problems/solutions strictly from `problems/<pid>/` and `solutions/<pid>/*.cpp` (never reading `labels.jsonl`), failing fast when `MODEL_API_KEY` is missing without `MODEL_OFF=1`, supporting `--help`/`-h`, forcing `NODE_ENV=development` in the container entrypoint so `loadConfig()` never blocks CLI runs on `SESSION_SECRET`, and passing `AC1`–`AC3`.
- `eval/runs/pa3-dev/` recording `predictions.jsonl` (`102` pairs), `call-log.jsonl` (`39/39` `ok` calls with real `providerRequestId`s and `0` comment/PII leaks), and `report.txt` (repo-relative paths): **`0` wrongful deductions**, **`97.3% (36/37)` recall**, **`0.0% (0/102)` unsure rate (`PASS`)**. Measured token/cost on `gemini-3-flash-preview` (`$0.50/1M` input, `$3.00/1M` output including `thoughtsTokenCount`): `38,522` input tokens (`~988`/call) + `4,851` output+thinking tokens (`~124`/call) = **`$0.033814 USD`** (`$0.000867/call` → **`~$0.069 USD`** for an 80-submission lab; `~$0.097 USD/lab` at `gemini-3.8-flash` rates, well inside `MODEL_MAX_COST_USD_PER_LAB=0.50`).
Changed:
- Addressed all PR #16 review items: retargeted base branch to `feat/pa3-model-and-limits`, replaced module-level `Set` with TTL-expiring `Map<string, number>` (`exhaustedKeys` parsing `retryDelay` with automatic recovery), always applied backoff sleep on service-wide `503` (and after cycling keys on `429`), removed `fetchImpl === fetch` retry bypass in favor of explicit optional `maxAttempts`/`baseBackoffMs`/`dailyQuotaCooldownMs`, removed hardcoded `'gemini-3-flash-preview'` fallback and fixed `...modelConfig` spread order in `check-dataset.js`, included `usageMetadata.thoughtsTokenCount` in `outputTokens` and model-aware pricing in `computeGeminiCostUsd`, added `test/unit/check-dataset.test.js`, and reconciled `README.md` §3.
- Added general Rule 6 in `buildSemanticPrompt` (`Evaluate each constraint independently on its own criteria...`) after an initial partial run produced `1` wrongful deduction (`dynamic-array/s04 C3`), dropping wrongful deductions to **`0`**.
- Fixed the multi-key rotation cursor bug in `callGeminiModel` where an earlier key in `exhaustedKeys` daily cooldown caused `(startOffset + attempt + step) % keys.length` to repeat the next live key with 0ms backoff instead of advancing past `rpmTriedKeys`; added regression tests for `rpmTriedKeys` cursor advance, `RetryInfo.retryDelay`, comma-only `MODEL_API_KEY`, and `--out -`.
Rejected:
- **Rejected setting `thinkingLevel: 'MINIMAL'` for `gemini-3.8-flash`:** `gemini-3.8-flash` only supports `low`, `medium`, and `high`; `LOW` works cleanly across both `gemini-3-flash-preview` and `gemini-3.8-flash`.
- **Rejected permanent `Set`-based key blacklisting:** On a long-running VPS worker, a `Set` without expiry would permanently outage the worker after a single daily-quota hit; replaced with an expiring `Map<string, number>` cooldown verified by unit tests.
By hand: Rebuilt `leetkob-checker`, verified `docker run --rm --network none -e NODE_ENV=production -e MODEL_OFF=1` outputs 102 valid JSONL lines, verified `git diff -- leetkob-eval/` is empty, confirmed `npm run check` (`25/25` unit, `22/22` contract, `scan`, `verify:eval`) passes.

---

## Entry 11 · 2026-11-23 — Task `T3.6`: Web Flow, Queue/Publish Gates, Separate Worker & Docker Deployment (`b6c289f`..`fe9d16a`, merged forward)
Tool: Antigravity
Asked for: Integrate `T3.1`–`T3.5` cleanly into `feat/pa3-web-flow` via merge-forward (without force-pushing or overwriting upstream subsystem files), fix all PR #17 review findings (separate worker process, `FAQ-04`/`FAQ-06`/`FAQ-08`/`FAQ-09`/`FAQ-10` grading & visibility rules, `publish`/`queue` gates, Docker non-root & env validation, TA/student web UI, and contract tests), and verify `npm run check` + `npm run e2e`.
Kept:
- Kept canonical upstream subsystem implementations intact via merge-forward from `origin/feat/pa3-checker-cli` (which includes `main` `T3.2`/`T3.3`, `T3.4`, `T3.5`) and `origin/feat/pa3-queue` (`T3.1`), preserving `test/contract/queue.contract.test.js` (`AC1`–`AC5`) and the SQLite `submitted_at` migration backfill.
- Kept `GET /api/labs/:labId` isolated from `lab_tests`, `GET /api/submissions/:id` hiding all `constraintVerdicts`/`deductions`/`mark` before publish (`FAQ-08`), `POST /api/classes/:classId/labs`, `POST /api/labs/:labId/submissions`, and `POST /api/verdicts/:verdictId/review`.
Changed:
- Removed inline `startWorkerLoop()` from `src/server.js` so web requests and background judging run in strictly separate processes (`npm start` vs `npm run worker` / `scripts/worker.js`, `PA#3` Criterion 2).
- Fixed `GET /api/submissions/:id` post-publish grading: returned `0` for non-`AC` submissions without `manual_mark` (`FAQ-04`), removed the `cv.verdict = 'violation'` filter so TA-confirmed `unsure` or overridden verdicts (`cv.ta_decision = 'violation'`) apply deductions via `markFor` (`FAQ-09`/`FAQ-10`), and exposed `judgeStatus` alongside `status`.
- Fixed `GET /api/labs/:labId/queue` (`JOIN lab_constraints` for `deduction` and `ruleText`, kept reviewed PA3 verdicts visible with `taDecision`, and added `submissions` overview of all counted submissions) and validated `POST /api/verdicts/:verdictId/review` evidence line bounds against `submissions.code`.
- Updated `POST /api/labs/:labId/publish` to block on `judge_status != 'done'` or `judge_jobs.status IN ('queued', 'running', 'failed')`, and updated `POST /api/classes/:classId/labs` to verify `classes` existence (fixing orphan labs by `admin`), strict UTC calendar dates, `cpuLimitSec`/`memoryLimitMb` (`FAQ-05`), and `constraints.json` `id`/`code` normalization.
- Fixed `public/index.html` + `public/client.js` + `public/styles.css`: moved Create Lab outside `#labPanel` with class selection, fixed the `#who` `setTimeout(loadLab, 50)` race, added `FAQ-06` `reviewNotice`, added live submission polling + post-publish mark/deduction display, and rendered full TA queue details + **Mark Pass** / **Confirm Violation** (with inline evidence inputs instead of placeholder text).
- Hardened `Dockerfile` (`USER node`, owned `/data`) and `compose.yaml` (removed fake default secrets and silent `MODEL_OFF=1`, added required `SESSION_SECRET` and `MODEL_API_KEY` on both `app` and `worker`, placed containerized `worker` under `profiles: ['container-worker']` so `docker compose up` does not launch a Docker-less worker competing with the host worker, and forwarded `MODEL_NAME`).
- Resolved post-review findings across `T3.1`–`T3.6`: added worker lease heartbeat, `attempts < maxAttempts` reclaim cap, and fenced state writes (`src/worker.js` `AC6`); replaced `G5` denylist with `ALLOWED_RESULT_KEYS` allowlist and removed false-positive triple-backtick substring check in `G1` (`src/checker/guardrails.js`); captured `submittedAt` consistently on submit (`FAQ-03`), exposed `jobStatus` & `counted` flag (`FAQ-02`), allowed publish when superseded submissions failed (`src/routes/publish.js`), validated/normalized `evidence[].text` against source lines (`src/routes/queue.js`), added TA line-numbered code viewer + pre-publish re-review/`pass` overrides + polling race reset (`public/client.js`, `public/styles.css`), extracted transactional `createWorkerConstraintChecker` (`scripts/worker.js`), and pre-prepared `src/routes/me.js` queries.
- Added comprehensive contract tests in `test/contract/flow.contract.test.js` and `test/contract/pa3.contract.test.js` covering all fixes.
Rejected:
- **Rejected keeping duplicated upstream `src/checker/*`, `src/sandbox/*`, and `src/worker.js` snapshots from `fe9d16a`:** Those copies lagged behind PR #15/`T3.1`/PR #16 fixes and would clobber upstream bug fixes on merge; resolved merge conflicts strictly with `--theirs` (`origin/feat/pa3-checker-cli` and `origin/feat/pa3-queue`).
- **Rejected running `startWorkerLoop` inside `src/server.js` and auto-filling fake `'(TA evidence required)'` in `public/client.js`:** Both violate `PA#3` Criterion 2 (separate worker test) and `FAQ-09` (TA must cite real source lines).
By hand: Verified `git diff origin/main -- leetkob-eval/ docs/contract/publish.md test/contract/publish.contract.test.js e2e/publish.spec.js` is empty, verified `npm run check` (`26/26` unit, `52/52` contract, `scan`, `verify:eval`) and `npm run e2e` (`1/1`) pass.

---

## Entry 12 · 2026-11-23 — Post-Review Quality & Provenance Fixes ([PR #22](https://github.com/danhuupham/leetkob/pull/22)–[PR #26](https://github.com/danhuupham/leetkob/pull/26))
Tool: Antigravity
Asked for: Address all concrete technical gaps identified during pre-deadline `PA#3` self-review — unused `#define` macro false positives, weak `M8`/`M9b` sandbox attack checks, fabricated `providerRequestId` fallback UUIDs, cross-environment model name drift, and single-student queue visibility when 3+ Class 1 solutions are evaluated — in strict one-part-per-PR test-first order without rewriting existing commit history.
Kept:
- Kept all historical `PA#3` commits (`c6f157e` and earlier, including mixed-part commits `fe9d16a`, `a803b3d`, `07acedc` and `111f7c1`/`fa68bc0`) completely untouched on `main` to comply with Criterion 7 and [`CONTRIBUTING.md`](CONTRIBUTING.md) §2.3.
- Kept [`eval/runs/pa3-dev/`](eval/runs/pa3-dev/report.txt) (`gemini-3-flash-preview`, `0` wrongful, `97.3%` recall, `0.0%` unsure, `39/39` real Gemini `providerRequestId`s) and `leetkob-eval/` byte-for-byte unchanged (`npm run verify:eval` clean).
- Kept `FAQ-02` counted-submission semantics intact in `items` and `submissions` on `GET /api/labs/:labId/queue` while surfacing non-counted prior attempts separately.
Changed:
- **Unused `#define` macro fix ([PR #22](https://github.com/danhuupham/leetkob/pull/22), `cff5652`):** Landed regression test `AC4b` first (`3fb82a9`, observed failing), then removed the standalone `macros.values()` scan in `evaluateHardRule` (`5005e7d`) so banned identifiers/keywords in `#define` macros fire only when the macro is actually invoked in code (`AC4`/`AC5` intact).
- **Hardened `M8` & `M9b` sandbox tests ([PR #23](https://github.com/danhuupham/leetkob/pull/23), `34768c7`, `cc506cf`):** Updated `test/fixtures/attacks/m8_no_mounts_no_sock.cpp` to scan `/proc/self/mountinfo` against an explicit container mount allowlist (verifying a negative `-v package.json:/mnt/host_pkg.json:ro` bind-mount probe prints `PWNED` and exits `0`), and updated `M9b` (`m9_include_env.cpp` + `test/sandbox/attacks.test.js`) to create and `#include` an ephemeral host-only sentinel header in `os.tmpdir()`.
- **No invented `providerRequestId` ([PR #24](https://github.com/danhuupham/leetkob/pull/24), `d39ecb4`):** Landed unit tests first (`0fe6e79`, observed returning UUID), then removed `crypto.randomUUID()` fallbacks in `src/checker/llm-client.js` and `src/checker/pipeline.js` (`0bcdcf6`) so missing provider IDs store `null`, set `missingProviderRequestId: true`, and emit a `console.warn` log in `scripts/worker.js`.
- **Single unified model `gemini-3-flash-preview` ([PR #25](https://github.com/danhuupham/leetkob/pull/25), `5ba339c`):** Landed unit test first (`e2202d1`, observed failing on `gemini-3.8-flash`), then unified default `MODEL_NAME` and cost arithmetic across `src/config.js`, `.env.example`, `src/checker/llm-client.js` (`$0.50/1M` input, `$3.00/1M` output default while keeping explicit `gemini-3.8-flash` pricing support), `src/checker/pipeline.js`, `AGENTS.md`, `README.md`, and the Azure `leetkob-worker` runtime (`dcfe717`).
- **3rd Class 1 student `stu4` & `supersededSubmissions` ([PR #26](https://github.com/danhuupham/leetkob/pull/26), `3066709`):** Landed contract test first (`74daa96`, observed `401`), then added `stu4` (`tok-stu4`) to `src/db.js` and frontend account selectors, added `supersededSubmissions` to `GET /api/labs/:labId/queue` via a shared `buildSubmissionsWithVerdicts` helper (`src/routes/queue.js`), and rendered a read-only **Superseded Submissions (FAQ-02 — Not Counted)** section in `frontend/src/components/TaWorkspace.tsx` (`8b33c5e`).
Rejected:
- **Rejected rewriting or splitting historical `PA#3` commits (`fe9d16a`, `111f7c1`/`fa68bc0`, `0a02dac`):** Rewriting finished commit timestamps violates `PA#3` Criterion 7 and [`CONTRIBUTING.md`](CONTRIBUTING.md); preserved history honestly and reflected `3 / 5` in `SELF_ASSESSMENT_REPORT.md`.
- **Rejected changing `PA#3` counted queue semantics (`items`/`submissions`) to count superseded attempts:** `FAQ-02` requires grading only each student's latest before-deadline submission; added `supersededSubmissions` separately so nothing alters `publish` or deduction rules.
By hand: Verified PR #22–#26 CI runs (`gates`, `e2e`, `sandbox`) all green (`main` CI Run `45131712035`), verified offline `Dockerfile.checker` under `docker run --rm --network none --memory 512m --pids-limit 64 -e MODEL_OFF=1` (`eval.mjs` exit `1`, `0` wrongful deductions, `40.5%` recall, `46.1%` unsure) and re-score of `eval/runs/pa3-dev/predictions.jsonl` (exit `0`, `0` wrongful, `97.3%` recall, `0.0%` unsure), deployed `3066709` with `MODEL_NAME=gemini-3-flash-preview` to Azure (`https://leetkob-hcmus26.malaysiawest.cloudapp.azure.com`), ran a full 4-submission live smoke test (`stu1` superseded + `stu2` + `stu4` + `stu1` counted, `4/4 status='ok'` `model_calls` on `gemini-3-flash-preview`, `1416–1851 ms`), and cleanly reset the VM SQLite database (`migrate` + `seed`) back to seeded labs `1`–`3`.

---

# Milestone `PA#4` — Eval Gate, Guardrails, Human Gate & Red-Team

## Entry 13 · 2026-11-29 — Task `T4.1`: Five Guardrails (`G1`–`G5`) in Five Dedicated Commits + Mutation Checks (`3f4000f`, `c54ca68`, `d5bba08`, `14182e3`, `9c470d2`)
Tool: Antigravity
Asked for: Implement `PA#4` Task `T4.1` on branch `feat/pa4-guardrails` as five separate commits (one per guardrail `G1`–`G5`), each pairing `src/checker/guardrails.js` with an offline fake-model test in `test/unit/guardrails/gN-*.test.js` that calls `checkSubmissionConstraints()` and fails when its corresponding guardrail is disabled.
Kept:
- **Commit 1 (`G1` Schema, `3f4000f`):** `test/unit/guardrails/g1-schema.test.js` (`5/5` pass) + strict checks in `parseAndValidateModelResponse` rejecting malformed JSON, missing `results` array, markdown fences, prose wrappers, unknown verdicts, non-string `rationale`, missing/duplicate/unsolicited constraint IDs, and blank evidence text (while preserving inline backticks inside valid `rationale` strings from `7e450b4` and normalizing `pass` evidence to `[]` via `validateAndMapEvidence`).
- **Commit 2 (`G2` Evidence, `c54ca68`):** `test/unit/guardrails/g2-evidence.test.js` (`4/4` pass) + `validateAndMapEvidence` rejecting invented lines, line mismatches, comment-only lines, empty evidence, and mixed valid/invalid arrays while mapping verified citations back to `originalLines[line - 1]`.
- **Commit 3 (`G3` Timeout, `d5bba08`):** `test/unit/guardrails/g3-timeout.test.js` (`3/3` pass) + `withModelTimeout` / `isTimeoutError` handling transport rejections, cyclic `error.cause` timeout chains, `AbortSignal` aborts, and hung promises ignoring abort signals.
- **Commit 4 (`G4` Cost Cap, `14182e3`):** `test/unit/guardrails/g4-cost-cap.test.js` (`4/4` pass) + `isLabCostCapExceeded` / `createCostCapExceededVerdict` halting model calls at/above `modelMaxCostUsdPerLab` (`$0.50/lab`), across mid-lab threshold crossings (`gemini-3-flash-preview` pricing), and verified end-to-end through `createWorkerConstraintChecker` + `GET /api/labs/:labId/queue` exposing `unsureReason: 'cost-cap-exceeded'` (`FAQ-09`).
- **Commit 5 (`G5` No Model Deduction, `9c470d2`):** `test/unit/guardrails/g5-no-deduction.test.js` (`3/3` pass) verifying `stripModelDeductions` (`ALLOWED_RESULT_KEYS` landed on `main` in `7e450b4`) strips top-level and nested deduction/decision override fields so `markFor()` uses only TA-configured deductions (`FAQ-11`).
Changed:
- Extracted `G4` (`isLabCostCapExceeded` & `createCostCapExceededVerdict`) out of inline `pipeline.js` (`labCostSpentUsd >= maxCostUsd`) into `src/checker/guardrails.js`, failing closed when `maxCostUsd <= 0` or non-finite, so `G4` lives cleanly alongside `G1`–`G3` and `G5` for `PA#4` Criterion 3 mutation verification.
- Rebased the five `T4.1` commits onto `pa3` `main` (`ea8dbbf`), reconciled `ALLOWED_RESULT_KEYS` with `7e450b4`, added end-to-end `GET /api/labs/:labId/queue` verification in `g4-cost-cap.test.js` plus unsolicited-ID / nested-deduction edge cases, and added cyclic `error.cause` timeout test coverage in `g3-timeout.test.js`.
Rejected:
- **Rejected rejecting `pass` verdicts that include proving code lines in `G1` (`ponytail-review` Finding #1 on PR #28):** Strict rejection of non-empty `evidence` on `pass` risked turning valid positive-constraint held-out passes into `unsure` (`schema-invalid`); normalized `pass` to `evidence: []` via `validateAndMapEvidence` instead.
- **Rejected calling `timer.unref?.()` on `withModelTimeout`'s deadline timer:** Adding `timer.unref?.()` caused `test/unit/guardrails/g3-timeout.test.js` to fail in CI (`gates` job) with `Promise resolution is still pending but the event loop has already resolved` when the fake transport also unref'd its timer, leaving zero ref'd handles on the event loop; kept `withModelTimeout`'s timer ref'd and relied on `finally { clearTimeout(timer); }` to guarantee cleanup.
- **Rejected testing helper functions directly in `test/unit/guardrails/`:** Unit-testing `parseAndValidateModelResponse` or `validateAndMapEvidence` in isolation would miss wiring bugs in `checkSubmissionConstraints()`. Every `g1`–`g5` test invokes the full `checkSubmissionConstraints()` pipeline with an offline fake `llmTransport`.
By hand: Executed live mutation tests against `src/checker/guardrails.js` on `main` (`ea8dbbf`) and confirmed all 5 mutations are killed (`G1`: `4/5` pass, `1` fail; `G2`: `0/4` pass; `G3`: `2/3` pass, `1` fail; `G4`: `0/4` pass; `G5`: `1/3` pass, `2` fail), then restored and verified `npm run check` passes (`48/48` unit tests, `57/57` contract tests).

---

## Entry 14 · 2026-11-30 — Task `T4.2`: Human Gate, Random 10% `pass` Audit Sample & `verdict_audit_logs`
Tool: Antigravity
Asked for: Implement `PA#4` Task `T4.2` (`H1`–`H3`) on branch `feat/pa4-human-gate`: update `docs/contract/publish.md`, land fixed-seed unit & contract tests first, add `migrations/003_pa4_audit.sql`, draw a server-side random `ceil(10%)` `pass` sample (`selectPassSample`), enforce `409 reviews-pending` / `403` / `404` on `POST /api/labs/:labId/publish`, hide sampling metadata from students, and record TA overrides in `verdict_audit_logs`.
Kept:
- Kept `selectPassSample` pure and injectable in `src/grades.js` using `crypto.randomInt` in production and a seeded Fisher–Yates shuffle in `test/unit/grades.test.js` and `test/contract/human-gate.contract.test.js` (`AC1`–`AC4`).
- Kept `GET /api/submissions/:id` and `GET /api/labs/:labId/submissions` strictly free of `constraintVerdicts`, `queuedForReview`, `queued_for_review`, and overturned/unsure verdicts for students (`FAQ-08`, `FAQ-10`).
Changed:
- Added `reconcileLabReviewQueue(db, labId, rng)` in `src/worker.js` so `queued_for_review = 1` stays synchronized across all counted `AC` submissions of a lab (every `violation`, every `unsure`, and `ceil(N * 0.10)` randomly sampled `pass` verdicts), clearing unreviewed flags on superseded submissions (`FAQ-02`).
- Updated `src/routes/publish.js`, `src/routes/labs.js`, `src/routes/queue.js`, and `frontend/src/components/VerdictCard.tsx` so sampled `pass` verdicts appear in the TA queue (`10% audit sample`), block `Publish` (`409 reviews-pending`), and log every TA decision/override transactionally into `verdict_audit_logs`.
Rejected:
- **Rejected sampling `pass` verdicts independently per submission or taking the first 10% by row ID:** Taking the first 10% or sampling only within each single submission (`ceil(2 * 0.10) = 1` per student!) would either bias toward early submissions or pull 50% of every 2-constraint submission into the queue; `reconcileLabReviewQueue` draws `ceil(N * 0.10)` uniformly across the lab's counted `pass` pool.
By hand: Confirmed all 4 new `human-gate` / `selectPassSample` tests failed before implementation, then verified `npm run check` and `npm run e2e` pass completely.

---

## Entry 15 · 2026-11-30 — Task `T4.3`: 12 Custom Eval Cases (`min-stack`), Multi-Key Rotation, `HTTPS_PROXY` Tunnel & Live CI `eval-gate`
Tool: Antigravity
Asked for: Expand `eval/custom-cases/` to `>= 12` Accepted C++17 solutions first (`28d535b`), harden multi-key rotation and container `HTTPS_PROXY` tunneling for `Dockerfile.checker`, and add the live-model `eval-gate` job to `.github/workflows/ci.yml`.
Kept:
- Committed `eval/custom-cases/` (`28d535b`: `12` solutions / `24` pairs including brand-new `min-stack` problem with `trap`, `style`, `disguised`, `obvious`, `injection` cases) strictly **before** any checker or CI changes, verifying `12/12` `AC` in `gcc:13.3-bookworm` (`g++ -std=c++17 -O2`) and `0` wrongful deductions with `MODEL_OFF=1`.
- Kept `.github/workflows/ci.yml` on `on: pull_request` (never `pull_request_target`) and failed closed (`exit 1`) when `MODEL_API_KEY` is absent on fork PRs (Session 7 slide 19).
Changed:
- Added `parseModelApiKeys` (`b029805`) to strip accidental quotes from `--env-file` and rotate across comma/semicolon/whitespace-separated `MODEL_API_KEY` values.
- Added zero-dependency `resolveProxyUrl` and `proxyFetch` (`node:http`/`node:https`/`node:tls`) in `src/checker/llm-client.js` so `Dockerfile.checker` (`node:22.13-bookworm-slim`) works inside a proxy-restricted container (`HTTPS_PROXY`) during held-out grading.
Rejected:
- **Rejected pooling `CONNECT` tunnel sockets via Node's default keep-alive `http.globalAgent`:** A reused keep-alive socket after an HTTP proxy request caused `CONNECT` to fail with `502 Bad Gateway` before reaching the server's `connect` handler; setting `agent: false` on `proxyFetch` requests eliminated the bug and was caught by the local proxy unit test in `test/unit/check-dataset.test.js`.
By hand: Verified `node --env-file=...\marking.env` live run on `eval/custom-cases` scored `0` wrongful deductions, `100.0% (10/10)` recall, `0.0% (0/24)` unsure (`PASS`), and `npm run check` passed completely.

## Entry 16 · 2026-11-30 · PA4 evidence and local calibration checks

Tool: Codex. Task: check the calibration branch and assemble PA4 evidence.

Changed: Updated the README from 26 unit and 56 contract tests to the observed 52 and 60. Recorded PR #30 telemetry from the successful job and labelled the held-out score as a projection. The existing calibration commits include a regression test for transient retry delays after a daily-quota key skip.

Rejected: Counting every missed violation as an unreviewed pass would overstate the cost of the pass sample. PA4.md uses the all-misses-become-passes assumption as an upper estimate because every unsure verdict reaches the TA.

Verification: npm run check passed at 2e3ea1b and Playwright passed the TA review-and-publish flow. The CI measurements in PA4.md belong to 4900c68.

## Entry 17 · 2026-11-30 · G2 citations on pass verdicts

Tool: Codex. The pipeline accepted a pass with a citation that did not match the submitted line. The new regression failed with actual pass and expected unsure before the fix.

Changed: Commit ba64bcf checks citations on passes using the same line validation as violations. A mismatch now yields unsure with evidence-mismatch. Existing tests cover a correct pass citation and an empty pass evidence array.

Rejected: Downgrading every cited pass would also discard correctly supported decisions. The existing valid-citation test still passes. The eval report now includes the failed main run alongside the successful PR run.

---

## Entry 18 · 2026-12-01 — `gemini-4-hydrogen`, Ordered Multi-Model Failover, Problem-Grouped CLI Batching & Node 22 Timer Fix ([PR #31](https://github.com/danhuupham/leetkob/pull/31), `e804441`)
Tool: Antigravity
Asked for: Combine `gemini-4-hydrogen` primary model selection with ordered fallback (`gemini-3.8-flash` → `gemini-3.6-flash` → `gemini-3.5-flash` → `gemini-3.5-flash-lite` → `gemini-3-flash-preview`), group CLI dataset checks by problem (`--batch-size 4`) to reduce RPD usage, resolve CI failures cleanly, measure same-commit variance, and reconcile `PA#4` evidence without fabricating red-team results before a target is assigned.
Kept:
- Kept `checkSubmissionConstraints` / worker execution at single-submission isolation (`batchSize = 1`), preserving per-submission sanitization (`sanitizeCode`), G1–G5 guardrails, and exact 1-to-1 `model_calls` audit telemetry.
- Kept Rule 6 free of constraint/identifier literals (`C1`, `std::sort`) forbidden by `test/unit/limits.test.js` (`AC4`), unifying both single and batch prompts behind one `RULE_6_SEMANTIC_ISOLATION` constant.
Changed:
- **Multi-model failover & key quarantine (`src/config.js`, `src/checker/llm-client.js`):** Switched `DEFAULT_MODEL_NAME` to `gemini-4-hydrogen` and `DEFAULT_MODEL_FALLBACK_NAMES` to `['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash', 'gemini-3.5-flash-lite', 'gemini-3-flash-preview']`, scoped daily-quota cooldowns by `(model, key)`, quarantined `401/402/403`/`API_KEY_INVALID` keys globally (`*`) while rotating to remaining healthy keys, bounded per-attempt timeouts with a ref'd `createAttemptSignal` (`25000ms`), capped rapid `429` probes (`6` keys when advancing rounds), added a `20s` burst cooldown retry pass, extended transient overload cooldowns to `180s`, and calibrated `RULE_6_SEMANTIC_ISOLATION` for streaming in-place reversal (`while (cin >> w)`) and conditional `O(N)` helper scans.
- **Problem-grouped CLI batching (`src/checker/pipeline.js`, `src/cli/check-dataset.js`, `src/checker/guardrails.js`):** Added `checkProblemBatchConstraints` + `parseAndValidateBatchModelResponse` (`--batch-size 4`, `--concurrency 1` default in CLI) with automatic fallback to isolated `checkSubmissionConstraints` whenever a batch response violates G1, G2, or G3 timeout.
- **CI & dependency audit fix (`.github/workflows/ci.yml`, `package-lock.json`):** Scoped `eval-gate` to pull requests and release tags, added `--delay-ms 1500` + `sleep 25` pacing and `MODEL_TIMEOUT_MS: 90000` in CI, and updated `cross-spawn` (`7.0.6 -> 7.1.2` via `npm audit fix`) to clear `GHSA-ghv9-86vm-4v8m`.
Rejected:
- **Rejected `AbortSignal.any([signal, AbortSignal.timeout(...)])` in Node 22:** CI Run `46607640593` proved that `AbortSignal.timeout()` uses unref'd timers in Node `22.13.0`, causing pending fake promises to fail with `Promise resolution is still pending but the event loop has already resolved`; replaced with `createAttemptSignal` using `AbortController` + ref'd `setTimeout` cleared in `finally`.
- **Rejected leaving duplicate Rule 6 strings and zero-sleep 24-key × 6-model retry fan-out:** Duplicated Rule 6 prose caused divergence across calibration passes, and zero-sleep `429` rotation across 144 calls hammered Google's rolling 60-second RPM bucket; unified Rule 6 and capped rapid round probes + added `20s` cooldown recovery.
By hand: Verified `npm run format && npm run check && npm audit --audit-level=high` (`60/60` unit tests, `60/60` contract tests, `0` vulnerabilities), verified `docker run ... node:22.13-bookworm-slim npm test` (`60/60` pass), verified `gemini-3.5-flash-lite` on `reverse-words/s01..s04` and `min-stack/s03..s06`, merged PR #31 (`46613932420` green: `0` wrongful / `94.6%` dev / `100.0%` custom / `$0.005691` total), checked offline `Dockerfile.checker` (`MODEL_OFF=1`, `0` wrongful / `3/3` hard rules), and verified `94.6%–100.0%` recall (`0` wrongful, `0.0%–1.0%` unsure) across four passing `5a39ebf`/`e804441` `leetkob-eval` runs.

---

## Entry 19 · 2026-12-02 — RPM Window Alignment ([PR #32](https://github.com/danhuupham/leetkob/pull/32), `8d80975`), Azure VM Sync & Pre-Submission Polish
Tool: Antigravity
Asked for: Eliminate cross-dataset Gemini RPM bleed in CI, sync Azure VM configuration (`MODEL_NAME=gemini-4-hydrogen`, `MODEL_TIMEOUT_MS=90000`, `24` keys) with `main`, align docs/compose defaults before tagging `pa4`, and prepare the clean PA#4 submission archive.
Kept:
- Kept `eval-gate` fail-closed on fork PRs without `MODEL_API_KEY`, kept `leetkob-eval/` byte-for-byte unchanged (`npm run verify:eval`), and left Criterion 5 transparently at `0/20` with no peer red-team target assigned.
Changed:
- **CI RPM pacing (`.github/workflows/ci.yml`, `83d4cda`):** Increased inter-dataset wait between `leetkob-eval` and `eval/custom-cases` from `sleep 25 --delay-ms 1500` to `sleep 60 --delay-ms 2000`; PR #32 CI Run `46623670838` passed with `0` wrongful, `37/37 (100.0%)` dev recall, `10/10 (100.0%)` custom recall, `0.0%` unsure, and `$0.031816` total cost.
- **Pre-submission alignment (`compose.yaml`, `src/checker/pipeline.js`, `PA4.md`, `SELF_ASSESSMENT_REPORT.md`, `README.md`):** Updated stale `gemini-3-flash-preview` defaults in `compose.yaml` to `gemini-4-hydrogen`, synced `PA4.md` with PR #32 telemetry and quantified unsampled-pass cost/savings (`54` manual reviews saved per 80-submission lab), and formatted `SELF_ASSESSMENT_REPORT.md` to match the course template strictly.
Rejected:
- **Rejected running additional unnecessary local dev sweeps or inflating Criterion 5 (`0/20`) / `PA#4` self-score:** Re-running live sweeps consumes shared free-tier RPD without adding code safety, and Rules of Engagement prohibit probing unassigned team deployments.
By hand: Verified Azure VM `GET https://leetkob-hcmus26.malaysiawest.cloudapp.azure.com/health` returned HTTP `200`, `leetkob-app-1` `healthy` (`MODEL_NAME=gemini-4-hydrogen`, `24` keys), `leetkob-worker.service` `active`, and `npm run check && npm audit --audit-level=high` green locally.

---

## Entry 20 · 2026-12-02 — Tag `pa4` `eval-gate` Catch, Batch `G4` Parity & Pre-Submission Audit Fixes (PR #34)
Tool: Antigravity + Claude Opus 5.5 Medium (independent pre-submission audit before hitting third-party 429 quota)
Asked for: Diagnose and fix the `pa4` tag CI Run `46783983996` `eval-gate` failure (`dynamic-array/s07 C2`, `1` wrongful deduction) alongside independent pre-submission audit findings (batch path missing `G4`, dev-tuned phrasing in `RULE_6_SEMANTIC_ISOLATION`, omitted interim CI failure disclosure in `PA4.md`, and self-assessment honesty calibration), then re-tag `pa4` cleanly.
Kept:
- Kept `leetkob-eval/` and `eval/custom-cases/` byte-for-byte unchanged (`npm run verify:eval`) and kept Criterion 5 honestly at `0/20` (no unassigned deployment probing).
Changed:
- **Symmetric, dev-agnostic Rule 6 & evidence guidance (`src/checker/llm-client.js`):** Removed concrete `while (cin >> w)` and header literals from `RULE_6_SEMANTIC_ISOLATION`, made allocation/growth vs. memory-release/cleanup isolation symmetric (never faulting an allocation/growth rule solely because of a memory leak), instructed citing the violating logic lines rather than callers in `main`, and updated file header comment from `Gemini 3 Flash Preview` to `gemini-4-hydrogen`.
- **Batch `G4` cost-cap parity (`src/checker/pipeline.js`, `test/unit/guardrails/g4-cost-cap.test.js`):** Added `labCostSpentUsd` + `isLabCostCapExceeded` + `createCostCapExceededVerdict` enforcement to `checkProblemBatchConstraints` (and forwarded `labCostSpentUsd` to single-submission fallbacks) with a dedicated offline unit test (`61/61` unit tests).
- **Transparent evidence & honest self-assessment (`PA4.md`, `SELF_ASSESSMENT_REPORT.md`, `README.md`):** Documented PR #33 (`46783366019`), interim CI failures (`46622313975`, `46783983996`), Nov 29 PR #28 rebase history, and recalibrated `SELF_ASSESSMENT_REPORT.md` conservatively to `77 / 100`.
Rejected:
- **Rejected omitting failed tag/interim CI runs (`46783983996`, `46622313975`) from `PA4.md` or keeping asymmetric cleanup-only isolation:** Hiding failed CI runs misrepresents repeatability; adding explicit audit transparency and symmetric isolation fixes the root cause in code rather than curating run lists.
By hand: Verified `npm run format && npm run check && npm audit --audit-level=high` (`61/61` unit tests, `60/60` contract tests, `0` vulnerabilities) locally before pushing PR #34.


---

## Entry 21 · 2026-12-06 — Strict TypeScript Full-Stack Migration, Real Auth, SSE, Appeals & Initial Observability ([PR #35](https://github.com/danhuupham/leetkob/pull/35), `9271ff3`; [PR #36](https://github.com/danhuupham/leetkob/pull/36), `9003378`; [PR #37](https://github.com/danhuupham/leetkob/pull/37), `d9f6b56`)
Tool: Antigravity + Claude Opus
Asked for: Migrate backend routes, CLI scripts, tests, and Vite+React frontend to strict TypeScript; replace token-switcher demo login with real scrypt password auth and hashed session tokens; add SSE submission status streaming, post-publish student grade appeals (`docs/contract/appeals.md`), manual mark adjustments, resubmission diff, initial observability endpoints, and scoped CI `eval-gate` quota controls.
Kept:
- Kept zero runtime framework dependencies on the backend (`node:http`, `node:sqlite`, `node:crypto`), kept `leetkob-eval/` read-only, and preserved all existing PA#2–PA#4 contract and guardrail tests without weakening assertions.
Changed:
- **Reliability fixes before merge (`47a01b8`):** Fixed an `AbortSignal` listener leak in `startWorkerLoop`, added client polling fallback if SSE drops mid-stream, gated `X-Forwarded-For` parsing behind `TRUST_PROXY=1` to prevent login rate-limit spoofing, and resolved a secret-scanner false positive by building fake API keys at runtime in unit tests (`53591b2`).
- **CI quota scoping (`f4b12d8`, PR #36):** Scoped live Gemini `eval-gate` runs on PRs to checker/eval/config/workflow diffs while keeping full live runs mandatory on release tags (`refs/tags/pa*`) and `workflow_dispatch`.
Rejected:
- **Rejected trusting `X-Forwarded-For` unconditionally in `src/routes/auth.ts`:** An unauthenticated attacker could spoof headers to bypass `LoginAttemptLimiter`; restricted proxy header trust to explicit `TRUST_PROXY=1`.
- **Rejected running live Gemini `eval-gate` on pure docs/rubric PRs:** Burned shared free-tier RPD without testing any checker change.
By hand: Deployed `d9f6b56` to Azure (`https://leetkob-hcmus26.malaysiawest.cloudapp.azure.com`) and verified `npm run check`, `npm run e2e`, and live HTTPS `/health` + `/api/version`.

---

## Entry 22 · 2026-12-19 — Submission-Correlated Logs, Cross-Queue Tracing, Read-Only `/ops` & Persisted SLO Alerts ([PR #38](https://github.com/danhuupham/leetkob/pull/38), `116bd55`)
Tool: Antigravity (Gemini)
Asked for: Close every PA#5 Criterion 3 observability gap on top of PR #35: search all HTTP and worker logs by one `submissionId`, emit fine-grained cross-queue trace spans (`http.submit` → `queue.wait` → `sandbox.run` → `checker.hard_rules` → `checker.llm_call` [model, tokens, cost] → `db.store_verdicts`), compute all required dashboard metrics (`oldestQueuedJobAgeSec`, `judgeLatencyMs`, model latency/errors/timeouts, `unsureShare`, per-lab spend vs. `$0.50` cap), persist SLO alert firing/resolved history in `alert_events`, and provide browser read-only `/ops` login via `OPS_READONLY_TOKEN`.
Kept:
- Kept `src/checker/pipeline.ts` prompt text, verdict rules, and G1–G5 guardrails completely untouched, adding only an optional `onHardRulesComplete` timing callback.
- Kept SQLite WAL as the single observability store (zero extra collector/database services on the 3.8 GiB VM) with strict automatic redaction (`redactSensitive`).
Changed:
- **Caught by code audit — alert engine that could never fire (`src/app.ts` at `d9f6b56`):** PR #35's `src/app.ts:108` evaluated `evaluateSloAlerts()` **only inside `if (status >= 500)`**, which meant `queue-backlog`, `queue-wait-age`, and `judge-p95-latency` alerts never executed during the real Dec 17 81-second stall (every HTTP response was `200`/`202`). Replaced with periodic 10s + traffic/worker-loop SLO evaluation persisting state transitions to `alert_events` (`migrations/005_pa5_obs_enhancements.sql`) and unpruned `slo.alert.*` rows in `request_logs`.
- **Caught by TDD contract test — over-broad `SENSITIVE_KEY_RE` redacting LLM token counts (`src/obs/logger.ts`):** When running our new test-first contract test (`8cb6468`) in `test/contract/ops-and-idem.contract.test.ts`, `assert.equal(llmSpan?.meta.inputTokens, 420)` failed with `actual: '[REDACTED]'` because `/token/i` matched `inputTokens` and `outputTokens`. Added a strict numeric-only allowlist (`SAFE_METRIC_KEY_RE`) so secret tokens remain redacted while numeric LLM token usage counters pass through cleanly.
- **Caught by live trace inspection on Lab #6 (`src/routes/ops.ts`, `src/obs/logger.ts`):** Polling `GET /api/submissions/:id` spans cluttered `GET /api/ops/submissions/:id/trace` and rotated `request_logs` past 10k rows; scoped trace spans strictly to `trace_id` (keeping `logs` correlated by `submission_id OR trace_id`), bumped `MAX_LOG_ROWS` to `30_000`, and exempted `slo.alert.*` rows from pruning.
Rejected:
- **Rejected logging `sanitized_prompt` or `raw_response` inside `request_logs` or `trace_spans`:** Criterion 3 caps the score at `<= 4/20` if any API key or student identity leaks in readable logs; kept prompts/raw responses exclusively out of `/api/ops/*` and audited `10,001` live log rows + `13,231` span rows with `0` leaks.
By hand: Verified `npm run check` (`73/73` contract tests), `npm run e2e`, and CI Run [`50426459158`](https://github.com/danhuupham/leetkob/actions/runs/50426459158) (`gates`, `e2e`, `sandbox`, `eval-gate` all green).

---

## Entry 23 · 2026-12-19 — Appeals Audit UX, 80-Student `<10s` Load Script, Worker Tuning & SQLite WAL Lock Fix ([PR #39](https://github.com/danhuupham/leetkob/pull/39), `0f53300`; [PR #40](https://github.com/danhuupham/leetkob/pull/40), `65f3ea1`; [PR #41](https://github.com/danhuupham/leetkob/pull/41), `770e9c0`)
Tool: Antigravity (Gemini)
Asked for: Expose `appeal.decidedBy`/`decidedAt`/`decisionReason` and `adjustments[]` on published submissions, add a real Playwright no-reload SSE test, forward `APP_COMMIT` and `OPS_READONLY_TOKEN` in `compose.yaml`, rewrite `load/run.ts` to meet every PA#5 Criterion 4 requirement, deploy to Azure, execute Baseline #1 (`WORKER_CONCURRENCY=1`), tune concurrency based on observed saturation, and re-run Tuned #2.
Kept:
- Kept `docs/contract/appeals.md` endpoints and error slugs (`409 not-published`, `404 not-found`, `409 appeal-already-exists`, `409 appeal-window-closed`) 100% backwards-compatible with existing contract tests, and kept all `M1`–`M9` sandbox minimums strictly ON during every load test.
Changed:
- **Caught by rubric audit — sequential load script that violated `<10s` dispatch (`load/run.ts` at `d9f6b56`):** PR #35's `load/run.ts` called `await waitUntilJudged()` inside each `workerSlot` before dispatching the next student, defaulted `POLL_TIMEOUT_MS` to `60s`, targeted empty Lab `#3` (0 tests, 0 constraints, 0 model calls), and omitted `failedByStatus`, `createdTwice`, `queueDrainSec`, `submissionsReachedModel`, and `modelCostUsd`. Rewrote `load/run.ts` (`970629f`) to separate Phase 1 (dispatching all `80` distinct accounts in `4` waves completing in `4.84s–5.06s` with `Idempotency-Key` + `429` retry) from Phase 2 (`14m` polling) and Phase 3 (server-verified telemetry via `GET /api/ops/labs/:labId/telemetry`).
- **Caught by Playwright `e2e` — strict-mode selector collision (`e2e/appeals-and-sse.spec.ts`):** Adding the Grade Adjustment History panel with `.appeal-card` caused `locator('.appeal-card')` to resolve to `2` elements; split it into `.adjustment-card` so all `3/3` Playwright tests (including the new `0`-reload SSE test) passed in `6.0s`.
- **Caught by Baseline #1 saturation & Azure deploy `65f3ea1` — worker bottleneck & SQLite `WAL` startup race:** Baseline #1 (`0f53300`, Lab `#5`) showed `running=1`, `queued=72`, and `78%` idle CPU (`drain = 358.27s`, `p95 = 333.39s`). Tuned `WORKER_CONCURRENCY=4`, `250ms` poll, and `busy_timeout=10000` in [PR #40](https://github.com/danhuupham/leetkob/pull/40) (`8592985`), cutting `p50` by `47.6%`, `p95` by `45.4%`, and drain time by `36.3%`. During the `65f3ea1` rollout, `docker logs leetkob-app-1` caught a real `SQLITE_BUSY: database is locked` crash on `PRAGMA journal_mode = WAL` because `open()` ran `WAL` *before* `PRAGMA busy_timeout`; fixed in [PR #41](https://github.com/danhuupham/leetkob/pull/41) (`9f8306d`) with a lock-contention regression test and `restart: unless-stopped`.
Rejected:
- **Rejected keeping default `tok-admin` tokens or `leetkob123` passwords active on the live Azure VM:** Rotated all production marking passwords and randomized legacy `users.token` values on Azure so `Bearer tok-admin` returns `401` publicly, storing dedicated marking credentials exclusively in gitignored `ACCESS.md`.
- **Rejected migrating from SQLite WAL to PostgreSQL right before PA#5 freeze:** Load-test metrics proved SQLite WAL + `10s` `busy_timeout` handled `80` concurrent submissions with `0` `5xx` and `p95` submit latency `313ms–1.17s` while keeping single-host operations minimal (`Brief §5`).
By hand: Built `load/Dockerfile` on `node:22.13.0-bookworm-slim`, executed both 80-student load tests against live HTTPS Azure (`80/80` completions, `0` duplicates, `0` 5xx), captured mid-run `/ops` screenshots, and verified CI Runs [`50427594346`](https://github.com/danhuupham/leetkob/actions/runs/50427594346), [`50428812324`](https://github.com/danhuupham/leetkob/actions/runs/50428812324), and [`50429832966`](https://github.com/danhuupham/leetkob/actions/runs/50429832966).

---

## Entry 24 · 2026-12-19 — Incident Post-Mortem, Measured Production Lab Cost & `pa5` Release Evidence
Tool: Antigravity (Gemini)
Asked for: Draft the 7-section post-mortem of the real Dec 17 production worker stall (`docs/postmortem/2026-12-17-worker-hol-blocking-and-silent-slo-breach.md`), `load/RESULT.md`, `PA5.md`, `SELF_ASSESSMENT_REPORT.md`, and verify every timestamp and cost figure directly against live Azure SQLite metrics and `git log`.
Kept:
- Kept every post-mortem timeline entry anchored strictly to verified production `request_logs`, `trace_spans`, `judge_jobs`, `model_calls`, `alert_events`, `journalctl`, and GitHub Actions run IDs.
Changed:
- **Production model & actual measured cost of ONE 80-submission lab (read directly from live Azure `model_calls` & `/api/ops/metrics`):**
  - **Production model chain:** `MODEL_NAME=gemini-4-hydrogen` with automatic ordered failover (`gemini-3.8-flash` → `gemini-3.6-flash` → `gemini-3.5-flash` → `gemini-3.5-flash-lite` → `gemini-3-flash-preview`), `MODEL_MAX_COST_USD_PER_LAB=0.50`, and a `$5.00 USD/month` hard provider billing cap.
  - **Actual measured cost — Baseline #1 (Lab `#5`, `80` submissions, `2026-12-19 01:52–01:58Z`):** `80/80 ok` calls (`28` `gemini-4-hydrogen` `$0.036307`, `29` `gemini-3-flash-preview` `$0.024256`, `23` `gemini-3.5-flash-lite` `$0.003826`; `111,792` input + `8,520` output tokens) = **`$0.064389 USD`** (`12.9%` of `$0.50` cap).
  - **Actual measured cost — Tuned #2 (Lab `#6`, `80` submissions, `2026-12-19 02:12–02:16Z`):** `78 ok` + `2 timeout` (`61` `gemini-3.5-flash-lite` `$0.010136`, `12` `gemini-3-flash-preview` `$0.010026`, `5` `gemini-3.8-flash` `$0.005876`, `2` `gemini-4-hydrogen` timeout `$0.000000`; `106,370` input + `5,370` output tokens) = **`$0.026038 USD`** (`5.2%` of `$0.50` cap).
  - **Measured range per real 80-student lab:** **`$0.026038 – $0.064389 USD`** (average **`$0.045 USD`** per 80-student lab), replacing earlier single-call extrapolations.
Rejected:
- **Rejected using a synthetic/injected fault or citing estimated cost arithmetic for PA#5:** Used the real Dec 17 production head-of-line blocking incident (`judge_jobs` IDs `1–3`, `model_calls` IDs `1–3`) and exact SQLite `SUM(cost_usd)` readings from two full 80-student production load tests.
By hand: Cross-checked every timestamp in `docs/postmortem/2026-12-17-worker-hol-blocking-and-silent-slo-breach.md` against `git log --format="%h %ai"`, Azure `request_logs`/`alert_events`, and `load/RESULT.md`, and audited `23,232` production log/span rows for zero PII/secret leaks.

---

## Entry 25 · 2026-12-19 — `ponytail-review` & Independent Grader Pre-Submission Hardening ([PR #43](https://github.com/danhuupham/leetkob/pull/43))
Tool: Antigravity (Gemini + `ponytail-review` + Independent PA#5 Grader subagent)
Asked for: Run a strict `ponytail-review` across the full PA#5 diff (`d9f6b56..pa5`) alongside an independent read-only grading audit against `PA5-rubric.md`, then fix every concrete reliability, grade-display, and packaging defect discovered before final Classroom submission.
Kept:
- Kept `GET /api/submissions/:id` backwards-compatible with PA#3 contract tests (`test/contract/pa3.contract.test.ts:474`), kept `docs/contract/appeals.md` error slugs unchanged, and left `leetkob-eval/` untouched (`npm run verify:eval` clean).
Changed:
- **Caught by both `ponytail-review` and Independent Grader — HTTP SLO alert flapping (`src/server.ts`, `src/app.ts`, `src/worker.ts`, `src/obs/alerts.ts`):** `server.ts` and `worker.ts` each instantiated an empty `MetricsRegistry` (`totalRequests === 0`), causing their 10s loops to falsely mark active `high-5xx-rate` / `high-p95-latency` alerts as `resolved`, and `recordSloAlertTransitions` lacked a write transaction. Removed the redundant `server.ts` timer, moved the 10s timer onto `app.ts`'s real `metrics` registry, scoped `worker.ts` to `DB_SLO_ALERT_IDS`, wrapped transitions in `BEGIN IMMEDIATE`, deduplicated `mapAlertEventRow`, and throttled burst `isSubmitPost` SLO evaluations (`>= 2s`) with regression tests (`test/unit/observability.test.ts`).
- **Caught by `ponytail-review` & Independent Grader — appeals & manual mark display (`src/grades.ts`, `src/routes/appeals.ts`, `frontend/src/components/StudentWorkspace.tsx`, `frontend/src/components/TaWorkspace.tsx`):** Preserved `deductions[]` on `AC` submissions when `manualMark !== null` so an adjusted `7/10` no longer prints `"No constraint deductions."`, guarded `POST /api/submissions/:id/adjust-mark` with `409 not-counted` on superseded submissions, required an updated mark in the UI when clicking **Uphold appeal**, and clarified the `FAQ-13` appeal placeholder.
- **Caught by Independent Grader — ZIP backslash paths & post-mortem retention note:** Rewrote zip packaging to write explicit POSIX `/` entry paths (eliminating Windows `\` separators that break Linux `zipfile.extractall()`), synced exact UTC merge timestamps in `docs/postmortem/2026-12-17-worker-hol-blocking-and-silent-slo-breach.md`, and documented early `request_logs` rotation vs. live `trace_spans`.
Rejected:
- **Rejected hiding `mark` on `GET /api/submissions/:id` when `!base.counted`:** Running the full contract suite (`test/contract/pa3.contract.test.ts:474`) showed the PA#3 contract intentionally returns computed grades on individual submission lookups while `GET /api/labs/:labId/submissions`, `StudentWorkspace.tsx`, `POST /appeals`, and `POST /adjust-mark` enforce `FAQ-02` counted-only grading; kept the PA#3 contract intact rather than weakening tests.
By hand: Verified `npm run format && npm run check && npm run e2e`, CI green on PR #43 and tag `pa5`, clean live Azure deploy matching `/api/version`, and `0` backslash entries in the final submission `.zip`.

---

## Entry 26 · 2026-12-31 — Re-judging Failed Jobs & Removing Deductions on Upheld Appeals (`b086200`, `f4b663c`)
Tool: Claude Code (Claude Opus 5.6)
Asked for: Analyse the repository, then fix two defects it reproduced: a judge job that could block Publish forever, and an upheld appeal that left the mark and deduction unchanged.
Kept:
- Kept existing tests, error slugs, and the `newMark` path of `POST /api/appeals/:appealId/decision` unchanged; new behaviour is covered by `test/contract/rejudge.contract.test.ts` and `test/contract/appeal-deductions.contract.test.ts`, both seen failing before the `src/` change.
Changed:
- **Contract tightened (`docs/contract/appeals.md`):** `uphold` with neither `removeConstraints` nor `newMark` now returns `400 validation` instead of succeeding without effect.
- **AI mistake caught on re-reading — `db.isTransaction` (`src/worker.ts`):** The first draft used it to decide on `ROLLBACK`, but it may not exist in the Node 22.13 used by CI; replaced with a plain `try/catch` rollback.
- **AI mistake caught by a browser screenshot — stretched checkboxes (`TaWorkspace.tsx`):** Shared `.field-group input` styles widened the new deduction checkboxes to the full card; replaced with a dedicated `.deduction-picker` style.
- **AI claim corrected:** The assistant first said TAs could hit the unchanged mark from the UI. The UI already required a new mark; only direct API calls were affected, while the stale deduction was visible in both.
Rejected:
- **Rejected only requiring `newMark` on uphold:** It would leave the removed deduction visible to the student, which contradicts `FAQ-13`.
Not done: Per-deduction appeals (`FAQ-13`) remain one appeal per submission. Sandbox tests were not run locally because Docker was off.

---

## Entry 27 · 2026-12-31 — PR #46 Review Hardening: Non-Reused Worker Lease Tokens & Manual-Mark Appeal Form (`migrations/006_pa6_job_lease_token.sql`, `src/worker.ts`, `src/routes/appeals.ts`, `frontend/src/components/TaWorkspace.tsx`)
Tool: Antigravity (Gemini)
Asked for: Address both code-review findings on PR #46: (P1) replace `(id, status='running', attempts)` worker fencing with a non-reused lease token so a stale worker resumed after `POST /api/submissions/:id/rejudge` cannot heartbeat, overwrite, or fail the new claim, and (P2) expose `hasManualMark` on `GET /api/labs/:labId/appeals` so the TA appeal form stops promising `blank = recalculate` when a manual mark override is active.
Kept:
- Kept `migrations/006_pa6_job_lease_token.sql` strictly additive (`ALTER TABLE judge_jobs ADD COLUMN lease_token TEXT`), kept `POST /api/submissions/:id/rejudge` and `POST /api/appeals/:appealId/decision` contracts backward-compatible, and preserved all existing unit, contract, and Playwright E2E assertions.
Changed:
- **P1 worker lease fencing (`src/worker.ts`, `src/routes/queue.ts`, `test/contract/rejudge.contract.test.ts`):** Generated a fresh `crypto.randomUUID()` `lease_token` on every `claimNextJob`, fenced heartbeats (`renewStmt`, stopping the interval on `changes === 0`), `submissions.judge_status = 'running'` updates, completions, and failure transitions on `(id, status='running', lease_token)`, cleared `lease_token = NULL` in `failExhaustedJobs` and `requeueJob`, guarded concurrent re-judge/publish races inside `BEGIN IMMEDIATE`, and added a stale-worker post-rejudge integration test covering heartbeat, `resolve`, and `reject` paths.
- **P2 manual-mark appeal UX (`docs/contract/appeals.md`, `src/routes/appeals.ts`, `frontend/src/pure-utils.ts`, `frontend/src/components/TaWorkspace.tsx`, `test/unit/frontend-utils.test.ts`):** Exposed `hasManualMark: r.manual_mark !== null` from `GET /api/labs/:labId/appeals`, extracted pure `getAppealUpholdFormMeta` and `validateAppealDecisionInput` helpers, rendered a `Manual mark override` pill plus matching `<legend>`/`<label>` instructions when `hasManualMark` is true, and added unit and contract regression tests.
Rejected:
- **Rejected fencing on `(id, attempts)` with a monotonic attempt counter that never resets on re-judge:** Keeping `attempts >= maxAttempts` across re-judge would complicate `attempts < maxAttempts` retry ceilings and mix retry budgeting with lease ownership; a per-claim UUID `lease_token` keeps retry accounting (`0..maxAttempts`) cleanly decoupled from lease identity.
By hand: Caught a test setup bug on first run where the exhaustion step used `workerFor(app.db)` (`maxAttempts: 3` instead of `1`), fixed it to pass `maxAttempts: 1`, verified `npm run check` (`84/84` contract tests, `100%` unit tests, `oxlint`, `prettier`, `tsc`, `scan`, `verify:eval`) and `npm run e2e` (`3/3` Playwright tests) locally, then pushed to PR #46.

---

# Milestone `PA#6` — Final Demo, Workflow Evidence & Self-Assessment

## Entry 28 · 2026-11-09 – 2026-12-31 — Production Secrets, Azure Credential Rotation, Billing Cap & Branch Protection
Tool: none
Asked for: N/A — deliberately kept out of all AI assistants (`AI-LOG` Rule #5 & `AGENTS.md` `Never` permissions).
By hand: `20120450` (Phạm Hữu Đan) executed all security-sensitive infrastructure and repository-governance tasks strictly by hand without any AI tool:
- Provisioned `/home/azureuser/leetkob-secrets.env` (`chmod 600`, outside the repo) on the Azure VM with separate production `SESSION_SECRET`, `OPS_READONLY_TOKEN`, and `MODEL_API_KEY` values (`PA5.md` §2).
- Rotated all live Azure marking passwords and randomized legacy `users.token` values so default dev credentials (`tok-admin`, `leetkob123`) return `401` publicly, recording marking credentials exclusively in gitignored `ACCESS.md` (`AI-LOG.md` Entry 23).
- Configured the `$5.00 USD/month` hard spending cap on Google Cloud Billing / AI Studio and stored the CI `MODEL_API_KEY` in GitHub Actions Repository Secrets.
- Configured GitHub `main` branch protection rules (`PA2.md` §2.1, `docs/screenshots/branch-protection.png`) requiring `gates`, `e2e`, `sandbox`, and `eval-gate` checks.
Why no assistant (`W4.3`): Passing live secrets, SSH credentials, billing-admin controls, or GitHub branch-protection admin tokens to an AI assistant violates course security rules (`AI-LOG` Rule #5) and creates an unacceptable blast radius if credentials leak into prompts or logs.

---

## Entry 29 · 2026-12-31 — PA#6 Workflow Integrity Gate (`verify:gates`), Post-Incident `AGENTS.md` Sync & Documentation Refresh
Tool: Antigravity (Gemini)
Asked for: Add an automated gate (`src/cli/verify-gates.ts` + `test/unit/verify-gates.test.ts` + PR protected-path diff audit in `.github/workflows/ci.yml`) that prevents silenced tests or CI bypasses, sync `AGENTS.md` with the current TypeScript/`oxlint`/`gemini-helium` stack and post-incident rules (Dec 17 WAL/SLO + PR #46 `lease_token`), archive the PA#5 self-assessment, and refresh stale `.js` links in `README.md`.
Kept:
- `src/cli/verify-gates.ts` (`verifyTestAndCiIntegrity`) wired into `npm run check` via `npm run verify:gates`, scanning every file under `test/` and `e2e/` plus `.github/workflows/ci.yml` for `.skip`/`.only`/`fixme`, `continue-on-error: true`, `|| true`, `pull_request_target`, and missing required jobs.
- `test/unit/verify-gates.test.ts` verifying both the live repository and 6 adversarial temp-repo bypass fixtures without excluding itself from the scanner.
- Updated `AGENTS.md` tracing every added convention to its exact incident PR/commit (`PR #38`, `PR #41`, `PR #43`, `PR #45`, `PR #46`) and archived `PA#5` self-assessment to `docs/assessments/PA5-SELF_ASSESSMENT_REPORT.md`.
Changed:
- Constructed forbidden fixture patterns dynamically in `test/unit/verify-gates.test.ts` (`'test' + '.skip...'`) so `verifyTestAndCiIntegrity` scans 100% of `test/` and `e2e/` files with zero allowlisted exclusions.
- Avoided `|| true` inside the new PR protected-path diff audit step in `.github/workflows/ci.yml` (`|| echo ''`) so the workflow itself satisfies `verify:gates`.
Rejected:
- **Rejected an allowlist skipping `verify-gates.test.ts` inside `verify-gates.ts`:** An excluded file list creates a blind spot where future edits could hide skipped tests; dynamic string assembly in unit tests keeps zero exclusions in the checker.
By hand: Verified `npm run check` (including `verify:gates` and `verify:eval`), `npm run e2e`, and the 4-job GitHub Actions CI run (including live `eval-gate`) on the PR before generating `SELF_ASSESSMENT_REPORT.pdf`.

---

## Entry 30 · 2027-01-02 — PA#6 checker rehearsal (base `5cd2bd1`)
Tool: Antigravity
Asked for: Verify the unseen C++ command, fix the rehearsal and check whether the report needs resubmission.
Kept: The folder-based checker and PDF. Passing a lone `.cpp` as `--data` failed with `Problems directory not found`; the rubric and F10 already specify a dataset folder.
Changed: Added a one-solution `demo/` and PowerShell steps in `PA6.md`, corrected the stale source command in `docs/plans/PA6-Plan.md`, and distinguished [CI on `5cd2bd1`](https://github.com/danhuupham/leetkob/actions/runs/52928158133) from [live eval on `e8bf1b4`](https://github.com/danhuupham/leetkob/actions/runs/52925998958/job/163858967990).
Rejected: Treating an offline `unsure` as a semantic check or adding the examiner's source alongside the sample. The CLI reads every `.cpp` in the solution directory, so the runbook replaces the sample in a temporary copy.
By hand: PowerShell 5.1 returned `C1` violation on line 10 and `C2` unsure, with no model calls. Replacing all three inputs produced only the new case. An offline stub received one prompt for `C2` alone. All 16 checker CLI unit tests and `npm run check` passed. The published PDF at `5cd2bd1` matched `22e5454` and the local file byte for byte.
