# PA4 self-assessment · LeeTKOB

Team members: Phạm Hữu Đan (20120450), Nguyễn Thành Vinh (21120595), Trần Đại Hiệp (23120256).

| Criterion | Score / Estimate | Evidence and limits |
| --- | ---: | --- |
| 1. Eval gate | **20/20** | Blocked [PR #30](https://github.com/danhuupham/leetkob/pull/30) on red recall (`81.1%`), fixed in checker-only `4900c68`, then passed green. Upgraded on [PR #31](https://github.com/danhuupham/leetkob/pull/31) (`e804441`) with CI `eval-gate` passing (`0` wrongful / `94.6%` recall / `1.0%` unsure on `leetkob-eval`; `0` wrongful / `100.0%` recall / `0.0%` unsure on `eval/custom-cases`; `$0.005691` total) plus multi-run variance (`94.6%–100.0%`, `0–2/102` pair flips). [PA4 evidence](PA4.md#eval-gate) |
| 2. Held-out run | **19/20 projected** | Across four passing `5a39ebf` / `e804441` `leetkob-eval` runs (`--model gemini-4-hydrogen --batch-size 4`) and CI `eval/custom-cases`, wrongful deductions stayed `0`, recall was `94.6%–100.0%`, and unsure rate was `0.0%–1.0%`. Live `Dockerfile.checker` container and `node:22.13-bookworm-slim` runtime verified. Exact grade depends on instructor held-out run. [PR #31 CI](https://github.com/danhuupham/leetkob/actions/runs/46613932420/job/142525959188) |
| 3. Five guardrails | **20/20** | `G1`–`G5` live in `src/checker/guardrails.js` with dedicated offline pipeline tests in `test/unit/guardrails/` (`60/60` unit tests total), mutation verification on all 5 guardrails, `G2` pass-citation validation (`ba64bcf`), and Node 22 ref'd `createAttemptSignal` timeout safety. [PR #28](https://github.com/danhuupham/leetkob/pull/28) · [Tests](test/unit/guardrails/) |
| 4. Human gate | **15/15** | `selectPassSample` draws server-side `crypto.randomInt` `ceil(10%)` passes, `POST /api/labs/:labId/publish` enforces `409 reviews-pending`, `403`, and `404`, student responses omit audit metadata, and `verdict_audit_logs` records TA overrides. [PR #29](https://github.com/danhuupham/leetkob/pull/29) · [Contract](test/contract/human-gate.contract.test.js) · [Cost and rationale](PA4.md#where-we-stop-it) |
| 5. Assigned-team report | **0/20** | Pending: lecturer has not assigned a peer red-team target as of December 1, 2026. |
| 6. AI log | **5/5** | Real-time Entries 13–18 in [`AI-LOG.md`](AI-LOG.md) cover `G1`–`G5`, human gate sampling, custom eval + proxy, Node 22 timer fix, key quarantine, Rule 6 calibration, and rejected approaches. |

**Provisional total: 79/100** (`79/80` across completed Criteria 1–4 + 6, including the projected `19/20` held-out band; Criterion 5 stays `0/20` pending target assignment).

## Open items

- Awaiting lecturer red-team target assignment for Criterion 5 (`0/20` until tested and reported).
- Final `pa4` release tag and submission archive will be produced after target update or final confirmation.
