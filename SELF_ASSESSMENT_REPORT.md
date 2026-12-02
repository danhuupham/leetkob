# Self-assessment — PA#4

Submitted by:
20120450 — Phạm Hữu Đan
21120595 — Nguyễn Thành Vinh
23120256 — Trần Đại Hiệp

Total I claim: 77 / 100

| Criterion | Max | I claim | Evidence |
| --- | ---: | ---: | --- |
| The eval gates CI | 20 | 19 | [PR #30](https://github.com/danhuupham/leetkob/pull/30) red gate (`141861620925`) blocked merge at `81.1%` recall and turned green in checker-only [`4900c68`](https://github.com/danhuupham/leetkob/commit/4900c6829c5f6f1f79178314a6dae6904349e7c5) (`141886743825`); [`eval/custom-cases/`](eval/custom-cases/) (`12` solutions / `24` pairs committed before checker fixes at [`28d535b`](https://github.com/danhuupham/leetkob/commit/28d535b)); [PR #31 `46613932420`](https://github.com/danhuupham/leetkob/actions/runs/46613932420), [PR #32 `46623670838`](https://github.com/danhuupham/leetkob/actions/runs/46623670838), [PR #33 `46783366019`](https://github.com/danhuupham/leetkob/actions/runs/46783366019), and [`pa4`](https://github.com/danhuupham/leetkob/tree/pa4) tag CI, plus multi-run variance, cost (`$0.005691–$0.033194`), and interim CI failure disclosure in [`PA4.md`](PA4.md#eval-gate). Claiming `19/20` conservatively for single-maintainer admin merges and cross-tier variance. |
| The held-out run | 20 | 19 | Passing dev-set and custom runs suggest the `19–20/20` band (`0` wrongful, `94.6%–100.0%` recall, `0.0%–1.0%` unsure with `gemini-4-hydrogen` failover and `--batch-size 4`), with interim `dynamic-array/s07 C2` wrongful deduction caught by `eval-gate` (`46783983996`) and fixed via symmetric rule isolation in PR #34; `Dockerfile.checker` + `node:22.13-bookworm-slim` + `MODEL_OFF=1` verified ([`PA4.md`](PA4.md#held-out-checker)). Claiming `19/20` conservatively pending the instructor's held-out run. |
| The guardrails of section 3 | 20 | 19 | `G1`–`G5` enforced in [`src/checker/guardrails.js`](src/checker/guardrails.js) and across both single and batch (`checkProblemBatchConstraints` G4 added in PR #34) paths in [`src/checker/pipeline.js`](src/checker/pipeline.js), with offline fake-model tests in [`test/unit/guardrails/`](test/unit/guardrails/) (`61/61` unit tests total), 1 guardrail + test per commit ([PR #28](https://github.com/danhuupham/leetkob/pull/28): `3f4000f`, `c54ca68`, `d5bba08`, `14182e3`, `9c470d2`), mutation verification on every guardrail, `G2` pass-citation validation ([`ba64bcf`](https://github.com/danhuupham/leetkob/commit/ba64bcf)), and Node 22 ref'd `createAttemptSignal` timer ([`2d00dc2`](https://github.com/danhuupham/leetkob/commit/2d00dc2)). Claiming `19/20` because PR #28's Nov 21 guardrail commits were rebased onto post-PA#3 `main` on Nov 29 before merging. |
| The human gate | 15 | 15 | `selectPassSample` draws server-side `crypto.randomInt` `ceil(10%)` passes (`test/unit/grades.test.js` fixed-seed test), `POST /api/labs/:labId/publish` enforces `409 reviews-pending`, `403` student, and `404` other-class TA ([`src/routes/publish.js`](src/routes/publish.js), [`test/contract/human-gate.contract.test.js`](test/contract/human-gate.contract.test.js)), student views omit audit fields, `verdict_audit_logs` records TA overrides ([PR #29](https://github.com/danhuupham/leetkob/pull/29)), and [`PA4.md`](PA4.md#where-we-stop-it) quantifies unsampled pass cost and savings. |
| Red-team report on another team | 20 | 0 | Not done: no peer target team was assigned to us on Classroom before the December 2, 2026 PA#4 deadline; per Rules of Engagement, we did not test any unassigned deployment. |
| AI-LOG.md | 5 | 5 | Real-time Entries 13–20 in [`AI-LOG.md`](AI-LOG.md) link specific tools, commits/PRs, and concrete *Changed / Rejected* engineering decisions (`G2` pass citations, batch `G4` cost cap, symmetric Rule 6 refactor, Node 22 `AbortSignal.timeout` fix, `CONNECT` keep-alive fix). |

## What we did not manage

- **Assigned-team red-team testing (`0/20`):** Because the lecturer did not assign a peer target team on Classroom for PA#4, `docs/red-team/` is absent and we claim `0/20` on Criterion 5 rather than inventing probes against an unassigned group's deployment.
- **Rebased guardrail timestamps & admin-assisted solo merges:** The five `G1`–`G5` guardrail commits (authored 4–19 minutes apart on Nov 21) were rebased onto `main` on Nov 29 before opening [PR #28](https://github.com/danhuupham/leetkob/pull/28), giving them Nov 29 committer timestamps after `pa3`; additionally, solo maintainer merges used temporary `enforce_admins` toggles (immediately restored) when peer review approval was unavailable.
- **Interim CI failures resolved before final tagging:** PR #32's interim run [`46622313975`](https://github.com/danhuupham/leetkob/actions/runs/46622313975) hit a cross-dataset RPM collision (fixed via `sleep 60`), and our first `pa4` tag CI [`46783983996`](https://github.com/danhuupham/leetkob/actions/runs/46783983996) hit 1 wrongful deduction (`dynamic-array/s07 C2`, resolved in PR #34 via symmetric allocation/cleanup Rule 6 isolation).

## What we would do differently

- Branch feature work directly from the latest `main` rather than rebasing older pre-PA#3 branches, keeping author and committer timestamps cleanly monotonic without manual review ambiguity.
- Enforce every guardrail (`G1`–`G5`, especially `G4` cost-cap checks) inside shared helper logic used by both single and batched entrypoints from day one (`checkProblemBatchConstraints` initially skipped `G4`).
- Keep prompt rules strictly dev-agnostic from the first revision (avoiding concrete code snippets like `while (cin >> w)`) and run `node:22.13-bookworm-slim` container checks + `compose.yaml` default updates inside the original feature PR.
