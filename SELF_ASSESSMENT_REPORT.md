# PA4 self-assessment · working estimate

Team members: Phạm Hữu Đan (20120450), Nguyễn Thành Vinh (21120595), Trần Đại Hiệp (23120256).

| Criterion | Current estimate | Evidence and limits |
| --- | ---: | --- |
| 1. Eval gate | 16/20 | The gate blocked PR #30 and passed after a checker-only fix. The three-run comparison is pending. [CI evidence](PA4.md#eval-gate) |
| 2. Held-out run | 17/20 projected | The published dev set yielded 0 wrongful deductions, 91.9% recall and 5.9% unsure at 4900c68. Those results fall in the 17-point band if reproduced on held-out data. A later main run recorded 1 wrongful deduction and 73.0% recall. The 17-point projection uses the successful PR result only and needs reassessment after candidate runs. [Main run](https://github.com/danhuupham/leetkob/actions/runs/46431541582) [Run](https://github.com/danhuupham/leetkob/actions/runs/46424769524/job/141886743825) |
| 3. Five guardrails | 20/20 | G1–G5 each have implementation and dedicated tests. A pipeline regression at `ba64bcf` checks a pass with an invented citation. [PR #28](https://github.com/danhuupham/leetkob/pull/28) · [Tests](test/unit/guardrails/) |
| 4. Human gate | 15/15 | Random pass sampling, pending-review refusal and class ownership checks are exercised at the API. [Contract](test/contract/human-gate.contract.test.js) · [Cost and rationale](PA4.md#where-we-stop-it) |
| 5. Assigned-team report | 0/20 | Awaiting the lecturer's target assignment as of November 30. |
| 6. AI log | 5/5 | Entries record the proxy transport choice, the failing reuse case, and the decisions behind the evidence report. [AI log](AI-LOG.md) |

**Provisional total: 73/100**, including the projected 17 held-out points.

## What we did not manage

Three same-commit live dev runs, the assigned-team report and release-tag CI evidence remain outstanding. Update this estimate when those results are available.
