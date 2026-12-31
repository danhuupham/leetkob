# LeeTKOB — Project Rules (`AGENTS.md`)

## Stack & Ports
- Node.js `>=22.13` (ESM, `node:http`, `node:sqlite`), strict TypeScript 7 (`src/*.ts`, `frontend/src/`), React 19 + Vite 8, `oxlint`, Prettier 3, Playwright.
- Ports: API + built UI on `PORT=3007` (Caddy TLS proxy in production at `https://leetkob-hcmus26.malaysiawest.cloudapp.azure.com`), Vite dev server on `:5173`.
- LLM (`PA#3`+): `gemini-helium` primary with ordered failover (`gemini-4-hydrogen` → `gemini-3.8-flash` → `gemini-3.6-flash` → `gemini-3.5-flash` → `gemini-3.5-flash-lite` → `gemini-3-flash-preview`) on server only (`$0.50/lab` cap, `$5/month` provider cap). Sandbox: Docker (`g++ -std=c++17 -O2`, `--network none`, `--user 65534:65534`, `--read-only`).

## Commands
- `npm ci` · `npm run build` · `npm run migrate` · `npm run seed` · `npm start` · `npm run worker` · `npm run format` · `npm run lint` · `npm run format:check` · `npm run typecheck` · `npm test` · `npm run contract` · `npm run test:sandbox` · `npm run scan` · `npm run verify:eval` · `npm run verify:gates` · `npm run check` · `npm run e2e`

## Conventions & Post-Incident Rules
- Named exports only; validate env once at startup in `src/config.ts` and never read `process.env` in `src/server.ts`, `src/app.ts`, or `src/routes/`.
- Return RFC 9457 `application/problem+json` on all `4xx`/`5xx`; never leak SQL, table names, or stack traces in `detail`.
- Check role + class ownership (`class_staff` / `enrollments`) **before** any SQL write (`403` for enrolled students, `404` for other classes; traced to [`f8f54cb`](https://github.com/danhuupham/leetkob/commit/f8f54cb) → [`3e1f53c`](https://github.com/danhuupham/leetkob/commit/3e1f53c), `AI-LOG.md` Entry 2).
- Root `DatabaseSync` on `server.__db` so V8 GC never finalizes prepared statements in `e2e` (traced to CI Run [`42586953474`](https://github.com/danhuupham/leetkob/actions/runs/42586953474) → [`3e1f53c`](https://github.com/danhuupham/leetkob/commit/3e1f53c), `AI-LOG.md` Entry 3).
- Set `PRAGMA busy_timeout = 10000` **before** checking/enabling `PRAGMA journal_mode = WAL` in `src/db.ts`, never gate SLO alert evaluation inside `if (status >= 500)`, and keep numeric LLM token counters (`inputTokens`/`outputTokens`) allowlisted in `src/obs/logger.ts` (traced to Dec 17 production incident → [PR #38](https://github.com/danhuupham/leetkob/pull/38) `106a6bb`, [PR #41](https://github.com/danhuupham/leetkob/pull/41) `9f8306d`, [PR #43](https://github.com/danhuupham/leetkob/pull/43) `4805fdb`, `AI-LOG.md` Entries 22–25).
- Fence every judge-worker heartbeat, running-status write, completion, and failure transition on a non-reused per-claim `lease_token` (`judge_jobs.lease_token`), never on `(id, attempts)` alone (traced to [PR #46](https://github.com/danhuupham/leetkob/pull/46) review `6569293931` → `bc26233`, `AI-LOG.md` Entry 27).
- Gate `X-Forwarded-For` behind `TRUST_PROXY=1` (`src/routes/auth.ts`) and neutralize spreadsheet formula prefixes (`=+-@`) in CSV exports (`frontend/src/pure-utils.ts`; traced to [PR #35](https://github.com/danhuupham/leetkob/pull/35) `47a01b8` & [PR #45](https://github.com/danhuupham/leetkob/pull/45) `2a821ff`).
- Follow [`CONTRIBUTING.md`](CONTRIBUTING.md), [`docs/plans/SHARED-CONTRACTS.md`](docs/plans/SHARED-CONTRACTS.md), and the brief format in [`docs/plans/PA3-Plan.md`](docs/plans/PA3-Plan.md)–[`PA5-Plan.md`](docs/plans/PA5-Plan.md) (goal, allowed/forbidden files, test-first acceptance criteria): commit under your own `<StudentID>@student.hcmus.edu.vn` identity, keep **one subsystem/guardrail per commit & PR**, land tests/eval cases **no later than** `src/`, and log real *Changed/Rejected* outputs (or `Tool: none`) in `AI-LOG.md`.

## Never
- Never pass secrets (`MODEL_API_KEY`, `SESSION_SECRET`, `.env`) or host mounts (`-v`, `docker.sock`) into the C++ judge sandbox.
- Never let an unreviewed LLM verdict change a student's mark before TA `Publish` (`FAQ-08`, `FAQ-12`), or use LLM output without schema + timeout checks.
- Never call a live LLM API in unit, contract, or e2e tests (`MODEL_OFF=1` for offline checker runs).
- Never edit `test/`, `e2e/`, `docs/contract/`, `eval.mjs`, `labels.jsonl`, or dev-set `.cpp` files to make a check pass, or reference dev-set IDs in prompts/rules (enforced by `npm run verify:eval`, `npm run verify:gates`, and `.github/CODEOWNERS`).
- Never silence checks with `|| true`, `continue-on-error: true`, `.skip`, `.only`, or `try/catch` around assertions (traced to [`a3e8fd6`](https://github.com/danhuupham/leetkob/commit/a3e8fd6) → [`2e82177`](https://github.com/danhuupham/leetkob/commit/2e82177) → [`f8f54cb`](https://github.com/danhuupham/leetkob/commit/f8f54cb), `AI-LOG.md` Entries 1–2; enforced by `npm run verify:gates`).
- Never commit `.env`, `marking.env`, `ACCESS.md`, or live keys, log secrets/student PII, rewrite finished commit timestamps, or push directly to `main`.

## Permissions
- **Allowed:** Read tracked files; edit `src/` and `frontend/src/`; run `npm run check`, `npm run e2e`, `git status`, `git diff`, `git log`.
- **Ask First:** Edit `docs/contract/`, `test/`, `e2e/`, `leetkob-eval/`, `eval/`, `.github/workflows/`, `migrations/`, `src/db.ts`, `.env.example`, or `package.json`; open/merge PRs; run live LLM evals.
- **Never:** Read/commit `.env`, `marking.env`, `ACCESS.md`, or live keys; configure production secrets, billing caps, or GitHub branch protection (`Tool: none` human-only tasks); expose secrets/network to the C++ sandbox; push straight to `main`; weaken tests, contracts, or eval labels.
