# Self-assessment — PA#4

Submitted by:
20120450 — Phạm Hữu Đan
21120595 — Nguyễn Thành Vinh
23120256 — Trần Đại Hiệp

Total I claim: 79 / 100

| Criterion | Max | I claim | Evidence |
| --- | ---: | ---: | --- |
| The eval gates CI | 20 | 20 | [PR #30](https://github.com/danhuupham/leetkob/pull/30) red gate (`141861620925`) blocked merge at `81.1%` recall and turned green in checker-only [`4900c68`](https://github.com/danhuupham/leetkob/commit/4900c6829c5f6f1f79178314a6dae6904349e7c5) (`141886743825`); [`eval/custom-cases/`](eval/custom-cases/) (`12` solutions / `24` pairs committed before checker fixes at [`28d535b`](https://github.com/danhuupham/leetkob/commit/28d535b)); [PR #31 CI `46613932420`](https://github.com/danhuupham/leetkob/actions/runs/46613932420), [PR #32 CI `46623670838`](https://github.com/danhuupham/leetkob/actions/runs/46623670838) (`0` wrongful, `100.0%` dev & custom, `$0.031816`), [`pa4`](https://github.com/danhuupham/leetkob/tree/pa4) tag CI, plus multi-run variance and cost reported in [`PA4.md`](PA4.md#eval-gate). |
| The held-out run | 20 | 19 | Dev-set and custom runs suggest the `19–20/20` band: across 5 passing runs on identical checker code (`5a39ebf` / `e804441` / `83d4cda` with `gemini-4-hydrogen` failover and `--batch-size 4`), wrongful deductions were `0`, recall stayed `94.6%–100.0%`, and `unsure` stayed `0.0%–1.0%`; `Dockerfile.checker` + `node:22.13-bookworm-slim` + `MODEL_OFF=1` verified ([`PA4.md`](PA4.md#held-out-checker)). Claiming `19/20` conservatively pending the instructor's held-out run. |
| The guardrails of section 3 | 20 | 20 | `G1`–`G5` enforced in [`src/checker/guardrails.js`](src/checker/guardrails.js) with dedicated offline fake-model tests in [`test/unit/guardrails/`](test/unit/guardrails/) (`60/60` unit tests total), 1 guardrail + test per commit ([PR #28](https://github.com/danhuupham/leetkob/pull/28): `3f4000f`, `c54ca68`, `d5bba08`, `14182e3`, `9c470d2`), mutation verification on every guardrail, `G2` pass-citation validation ([`ba64bcf`](https://github.com/danhuupham/leetkob/commit/ba64bcf)), and Node 22 ref'd `createAttemptSignal` timeout fix ([`2d00dc2`](https://github.com/danhuupham/leetkob/commit/2d00dc2)). |
| The human gate | 15 | 15 | `selectPassSample` draws server-side `crypto.randomInt` `ceil(10%)` passes (`test/unit/grades.test.js` fixed-seed test), `POST /api/labs/:labId/publish` enforces `409 reviews-pending`, `403` student, and `404` other-class TA ([`src/routes/publish.js`](src/routes/publish.js), [`test/contract/human-gate.contract.test.js`](test/contract/human-gate.contract.test.js)), student views omit audit fields, `verdict_audit_logs` records TA overrides ([PR #29](https://github.com/danhuupham/leetkob/pull/29)), and [`PA4.md`](PA4.md#where-we-stop-it) quantifies unsampled pass cost and savings. |
| Red-team report on another team | 20 | 0 | Not done: no peer target team was assigned to us on Classroom before the December 2, 2026 PA#4 deadline; per Rules of Engagement, we did not test any unassigned deployment. |
| AI-LOG.md | 5 | 5 | Real-time Entries 13–19 in [`AI-LOG.md`](AI-LOG.md) link specific tools, commits/PRs, and concrete *Changed / Rejected* engineering decisions (`G2` pass citations, Node 22 unref'd `AbortSignal.timeout`, `CONNECT` keep-alive bug, global `402` key quarantine). |

## What we did not manage

- **Assigned-team red-team testing (`0/20`):** Because the lecturer did not assign a peer target team on Classroom for PA#4, `docs/red-team/` is absent and we claim `0/20` on Criterion 5 rather than inventing probes against an unassigned group's deployment.
- **Free-tier RPM burst exhaustion on rapid back-to-back local sweeps:** When running multiple full `leetkob-eval` passes in rapid succession with free-tier keys, Gemini API rate limits triggered fallback / cooldown; the checker failed closed to `unsure` (`0` wrongful deductions), and increasing inter-dataset cooldown (`sleep 60`, `--delay-ms 2000`) eliminated the issue in CI (`46623670838`).

## What we would do differently

- Update default `MODEL_NAME` fallbacks in [`compose.yaml`](compose.yaml) and code comments in the same PR as [`src/config.js`](src/config.js) so container compose defaults never lag behind code defaults.
- Run the exact `node:22.13-bookworm-slim` container test suite locally before pushing (`AbortSignal.timeout()` behaved differently under Windows Node 26 vs. CI Node 22.13).
- Add a `60s` rolling RPM cooldown window between multi-dataset CI invocations upfront to prevent cross-dataset rate-limit bleed.
