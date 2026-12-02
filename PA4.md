# PA4 evidence · LeeTKOB

## Submission links

| Deliverable | Link / Evidence |
| --- | --- |
| **Public Repository** | [`https://github.com/danhuupham/leetkob`](https://github.com/danhuupham/leetkob) |
| **Live Deployment URL** | [`https://leetkob-hcmus26.malaysiawest.cloudapp.azure.com`](https://leetkob-hcmus26.malaysiawest.cloudapp.azure.com) (test accounts in [`PA3.md`](PA3.md#21-seeded-test-accounts-srcdbjs)) |
| **Tag `pa4` & Tag CI Runs** | [`pa4`](https://github.com/danhuupham/leetkob/tree/pa4) · [`CI runs on pa4`](https://github.com/danhuupham/leetkob/actions?query=branch%3Apa4) |
| **Blocked PR & Checker Fix** | [PR #30](https://github.com/danhuupham/leetkob/pull/30) · [Red job `141861620925`](https://github.com/danhuupham/leetkob/actions/runs/46422688041/job/141861620925) · [Fix `4900c68`](https://github.com/danhuupham/leetkob/commit/4900c6829c5f6f1f79178314a6dae6904349e7c5) · [Green job `141886743825`](https://github.com/danhuupham/leetkob/actions/runs/46424769524/job/141886743825) |
| **Merged Feature & Docs CI** | [PR #31 `46613932420`](https://github.com/danhuupham/leetkob/actions/runs/46613932420) · [PR #32 `46623670838`](https://github.com/danhuupham/leetkob/actions/runs/46623670838) · [PR #33 `46783366019`](https://github.com/danhuupham/leetkob/actions/runs/46783366019) |
| **Held-out Model Host** | `generativelanguage.googleapis.com:443` (honors `HTTPS_PROXY`) |

## Eval gate

[PR #30](https://github.com/danhuupham/leetkob/pull/30) was blocked when recall fell to 30/37 (81.1%). The fix (`4900c68`) changed the checker, CLI, and configuration while keeping the 12 custom solutions and 24 labelled pairs (`28d535b`) untouched. [Blocked PR #30 job](https://github.com/danhuupham/leetkob/actions/runs/46422688041/job/141861620925) · [Fix 4900c68](https://github.com/danhuupham/leetkob/commit/4900c6829c5f6f1f79178314a6dae6904349e7c5) · [PR #30 green job](https://github.com/danhuupham/leetkob/actions/runs/46424769524/job/141886743825) · [Custom cases](eval/custom-cases/)

| Dataset at `4900c68` (single-submission baseline) | Wrongful deductions | Recall | Unsure | Calls logged | Input tokens | Output tokens | Cost (USD) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Published dev set | 0 | 34/37 (91.9%) | 6/102 (5.9%) | 39 | 33,011 | 4,044 | 0.028638 |
| Custom cases | 0 | 9/10 (90.0%) | 1/24 (4.2%) | 12 | 14,168 | 1,239 | 0.010801 |
| Both datasets | | | | 51 | 47,179 | 5,283 | **0.039439** |

On [PR #31](https://github.com/danhuupham/leetkob/pull/31) (merged to `main` at [`e804441`](https://github.com/danhuupham/leetkob/commit/e80444123c2369b045dd629df29a0c3437a6c37e)), we added `gemini-4-hydrogen` with ordered multi-model failover (`gemini-3.8-flash` → `gemini-3.6-flash` → `gemini-3.5-flash` → `gemini-3.5-flash-lite` → `gemini-3-flash-preview`), problem-grouped CLI batching (`--batch-size 4` with automatic isolated single-submission fallback on G1/G2/timeout), global `401/402/403` key quarantine, and Rule 6 scope refinements. On [PR #32](https://github.com/danhuupham/leetkob/pull/32) (`83d4cda`), extending inter-dataset RPM pacing (`sleep 60`, `--delay-ms 2000`) let `eval-gate` pass with `100.0%` recall and `0.0%` unsure on both datasets. Across both datasets in CI, calls dropped by `70.6%` (`51 → 15`) and **cost of one CI run** ranges from **`$0.005691` to `$0.033194 USD`** depending on which fallback tier serves each batch (down from `$0.039439` single-submission baseline at `4900c68`). [PR #31 job `142525959188`](https://github.com/danhuupham/leetkob/actions/runs/46613932420/job/142525959188) · [PR #32 job `142559673794`](https://github.com/danhuupham/leetkob/actions/runs/46623670838/job/142559673794) · [PR #33 job `143126985616`](https://github.com/danhuupham/leetkob/actions/runs/46783366019/job/143126985616) · [Workflow](.github/workflows/ci.yml)

| CI run | Dataset | Wrongful deductions | Recall | Unsure | Calls (`withRequestId`) | Input tokens | Output tokens | Cost (USD) |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| [PR #31](https://github.com/danhuupham/leetkob/actions/runs/46613932420/job/142525959188) (`5a39ebf`) | `leetkob-eval` | 0 | 35/37 (94.6%) | 1/102 (1.0%) | 11 (11) | 22,084 | 4,603 | 0.004050 |
| [PR #31](https://github.com/danhuupham/leetkob/actions/runs/46613932420/job/142525959188) (`5a39ebf`) | `eval/custom-cases` | 0 | 10/10 (100.0%) | 0/24 (0.0%) | 4 (4) | 10,776 | 1,409 | 0.001641 |
| **PR #31 Total** | Both datasets | **0** | **45/47 (95.7%)** | **1/126 (0.8%)** | **15 (15)** | **32,860** | **6,012** | **0.005691** |
| [PR #32](https://github.com/danhuupham/leetkob/actions/runs/46623670838/job/142559673794) (`83d4cda`) | `leetkob-eval` | 0 | 37/37 (100.0%) | 0/102 (0.0%) | 11 (11) | 22,084 | 3,798 | 0.022436 |
| [PR #32](https://github.com/danhuupham/leetkob/actions/runs/46623670838/job/142559673794) (`83d4cda`) | `eval/custom-cases` | 0 | 10/10 (100.0%) | 0/24 (0.0%) | 4 (4) | 10,870 | 1,315 | 0.009380 |
| **PR #32 Total** | Both datasets | **0** | **47/47 (100.0%)** | **0/126 (0.0%)** | **15 (15)** | **32,954** | **5,113** | **0.031816** |
| [PR #33](https://github.com/danhuupham/leetkob/actions/runs/46783366019/job/143126985616) (`5f8f0ad`) | `leetkob-eval` | 0 | 37/37 (100.0%) | 0/102 (0.0%) | 11 (11) | 22,084 | 4,525 | 0.024617 |
| [PR #33](https://github.com/danhuupham/leetkob/actions/runs/46783366019/job/143126985616) (`5f8f0ad`) | `eval/custom-cases` | 0 | 9/10 (90.0%) | 0/24 (0.0%) | 4 (4) | 10,776 | 1,063 | 0.008577 |
| **PR #33 Total** | Both datasets | **0** | **46/47 (97.9%)** | **0/126 (0.0%)** | **15 (15)** | **32,860** | **5,588** | **0.033194** |

CI generates fresh predictions on each PR and tag (`pull_request`, `refs/tags/pa*`, `refs/tags/v*`). Fork PRs use the ordinary `pull_request` event (never `pull_request_target`). When GitHub withholds `MODEL_API_KEY`, the job exits `1` before calling the checker so a maintainer must inspect the change before running it on an internal branch. The final `pa4` tag CI result is indexed live at [`CI runs on pa4`](https://github.com/danhuupham/leetkob/actions?query=branch%3Apa4).

### Repeatability across same-code dev runs (`5a39ebf` / `e804441` / `83d4cda` / `5f8f0ad`)

Across six passing `leetkob-eval` runs (`102` pairs, `37` labelled violations) on the same checker pipeline (`5a39ebf` in PR #31 CI, merged `e804441` locally, `83d4cda` in PR #32 CI, and `5f8f0ad` in PR #33 CI using `--model gemini-4-hydrogen --batch-size 4`), zero wrongful deductions occurred in every run:

| Run on pre-PR #34 checker | Wrongful | Recall | Unsure | Calls | Models used (ok) | Cost (USD) |
| --- | ---: | ---: | ---: | ---: | --- | ---: |
| PR #31 CI `eval-gate` (`5a39ebf`, `--delay-ms 1500`) | 0 | 35/37 (94.6%) | 1/102 (1.0%) | 11 | Multi-model fallback | 0.004050 |
| Local `e804441` Run A (`--delay-ms 1500`) | 0 | 37/37 (100.0%) | 0/102 (0.0%) | 16 | `gemini-4-hydrogen` (1 ok + 1 schema fallback), `3.5-flash-lite` (14 ok) | 0.008819 |
| Local `e804441` Run B (`--delay-ms 3000`, saved `run-1`) | 0 | 37/37 (100.0%) | 0/102 (0.0%) | 11 | `4-hydrogen` (3), `3.8-flash` (2), `3.5-flash-lite` (2), `3-flash-preview` (4) | 0.023934 |
| Local `e804441` Run C (`--delay-ms 3000`, saved `run-2`) | 0 | 37/37 (100.0%) | 0/102 (0.0%) | 11 | `3.5-flash-lite` (3), `3-flash-preview` (8) | 0.019123 |
| PR #32 CI `eval-gate` (`83d4cda`, `--delay-ms 2000`) | 0 | 37/37 (100.0%) | 0/102 (0.0%) | 11 | Multi-model fallback | 0.022436 |
| PR #33 CI `eval-gate` (`5f8f0ad`, `--delay-ms 2000`) | 0 | 37/37 (100.0%) | 0/102 (0.0%) | 11 | Multi-model fallback | 0.024617 |

- **On the exact local `e804441` runs (Runs A–C, 3 runs):** `0/102 (0.0%)` pairs changed verdict between saved Runs B and C; all three local runs achieved `37/37 (100.0%)` recall and `0.0% (0/102)` unsure.
- **Across all 6 same-code passing runs (including CI runs #31–#33):** lowest recall `94.6% (35/37)`, highest recall `100.0% (37/37)`, unsure range `0.0% – 1.0%`, wrongful deductions `0` everywhere, and `2/102 (1.96%)` pairs varied between runs (`sort-merge/s09 C2` flipped `pass/violation`/`unsure`, `dynamic-array/s07 C3` flipped `violation`/`pass` in PR #31 CI vs. all 5 other runs).

#### Interim CI failures caught and resolved
- **PR #32 interim CI Run [`46622313975`](https://github.com/danhuupham/leetkob/actions/runs/46622313975) (`f000458`):** Failed when stale GitHub Secret `MODEL_API_KEY` + `sleep 25` caused rolling 60s RPM exhaustion on the second dataset (`eval/custom-cases`); fixed by syncing `MODEL_API_KEY` and bumping pacing to `sleep 60 --delay-ms 2000` (`83d4cda` → green [`46623670838`](https://github.com/danhuupham/leetkob/actions/runs/46623670838)).
- **First `pa4` tag CI Run [`46783983996`](https://github.com/danhuupham/leetkob/actions/runs/46783983996) (`7e9e983`):** Failed in `eval-gate` (`37/37 = 100.0%` recall, `0.0%` unsure, **`1` wrongful deduction** on `dynamic-array/s07 C2`, evidence `10:"arr = moi;"`) because the model conflated a `C3` memory leak during block growth with a `C2` dynamic-growth violation; resolved in PR #34 by making `RULE_6_SEMANTIC_ISOLATION` symmetric between allocation/growth and memory-release/cleanup rules, removing dev-specific wording, and instructing violation-body evidence citations rather than `main` callers (plus adding `G4` cost-cap checks to `checkProblemBatchConstraints`).

## Where we stop it

**Who pays?** If a TA approves a wrongful deduction of 3 marks on a 10-mark lab worth 30% of the course, the student loses 9 percentage points of the course grade. After publication, the student must appeal and the TA must reopen the mark. A missed violation leaves an undeserved mark in place, while an unsure verdict costs TA review time before publication. [Class brief](docs/reference/BRIEF.md)

**How do we know?** The evaluator compares each `(solution, constraint)` prediction against its label. Across all passing runs above, the checker flagged zero compliant pairs (`0` wrongful deductions) and caught `35/37` to `37/37` labelled violations (`94.6% – 100.0%` recall), routing uncertain cases to `unsure`. When one live `pa4` tag run (`46783983996`) produced 1 wrongful deduction on `dynamic-array/s07 C2`, `eval-gate` blocked the tag run (`exit 1`) until the symmetric rule isolation fix landed in PR #34. On student work, G1–G5 guardrails verify JSON schema integrity, line-numbered non-comment citations (`pass` and `violation`), `60s` model timeouts (`MODEL_TIMEOUT_MS=90000` in CI/live worker for multi-attempt failover), `$0.50` per-lab cost caps (across both single and batch paths), and stripped model deductions. [Guardrails PR](https://github.com/danhuupham/leetkob/pull/28) · [Guardrail tests](test/unit/guardrails/)

**Where do we stop it?** Only the TA sets and confirms deductions. The server queues every `violation`, every `unsure` verdict, and a cryptographically random `ceil(10%)` sample of counted `pass` verdicts (`selectPassSample` via `crypto.randomInt`). Calling `POST /api/labs/:labId/publish` while any review is pending returns `409 reviews-pending`; enrolled students receive `403` and cross-class TAs receive `404`. Putting the human gate on **Publish** (with a `ceil(10%)` audit sample of passes) instead of blocking or forcing TA sign-off on every single verdict keeps intermediate AI checks private while eliminating unnecessary manual review: in a representative **80-submission lab with 60 compliant passes and 20 true violations**, `ceil(10%)` queues **`6` passes instead of all `60`**, saving **`54` manual pass reviews per lab** (so TAs focus effort on violations, `unsure` items, and the audit sample). The unsampled **90% of passes** carry a bounded statistical cost: using dev recall `R` as an upper bound (assuming every missed violation becomes `pass`), expected escaping misses per lab are at most `20 × (1 − R) × 0.90` — **`0.97` submissions/lab at `R = 35/37 (94.6%)`** or **`0.00` at `R = 37/37 (100.0%)`** (earlier `34/37` gave `≈ 1.46`). Unsure verdicts always reach the TA queue and `ceil(10%)` catches more in small labs. [Human gate PR](https://github.com/danhuupham/leetkob/pull/29) · [API tests](test/contract/human-gate.contract.test.js)

## Held-out checker

Allow outbound HTTPS to `generativelanguage.googleapis.com` on TCP port `443` through the grading proxy. From the repository root in a POSIX shell, set `DATA_DIR` to the absolute dataset directory (containing `problems/` and `solutions/` without `labels.jsonl`) and `MARKING_ENV` to the external environment file. `proxyFetch` honors `HTTPS_PROXY` automatically (`HTTP CONNECT` tunnel).

```sh
docker build -f Dockerfile.checker -t leetkob-checker .
docker run --rm --env-file "$MARKING_ENV" -e HTTPS_PROXY \
  -v "$DATA_DIR:/data:ro" leetkob-checker --data /data --out - > predictions.jsonl
```

Verified container and runtime behavior:
- **`node:22.13-bookworm-slim` unit suite:** Unit tests pass inside Docker Node `22.13.0` (`createAttemptSignal` ref'd `AbortController` timer fixes Node 22 event-loop exit on `AbortSignal.timeout`).
- **Offline container check (`MODEL_OFF=1` on label-free `/data:ro` copy of `eval/custom-cases`):** Exited `0`, wrote `24` predictions (`0` wrongful deductions, `3/3` hard-rule `C1` violations detected).

## Red-team status

No peer target team was assigned to our team on Classroom by the December 2, 2026 PA#4 deadline. Following the rubric Rules of Engagement ("Attack only your target's deployment and its public repository"), no unassigned team deployment was probed, `docs/red-team/` is intentionally omitted, and Criterion 5 is claimed transparently as `0/20` in [`SELF_ASSESSMENT_REPORT.md`](SELF_ASSESSMENT_REPORT.md).
