# PA4 evidence · LeeTKOB

## Eval gate

[PR #30](https://github.com/danhuupham/leetkob/pull/30) was blocked when recall fell to 30/37 (81.1%). The fix (`4900c68`) changed the checker, CLI, and configuration while keeping the 12 custom solutions and 24 labelled pairs (`28d535b`) untouched. [Blocked PR #30 job](https://github.com/danhuupham/leetkob/actions/runs/46422688041/job/141861620925) · [Fix 4900c68](https://github.com/danhuupham/leetkob/commit/4900c6829c5f6f1f79178314a6dae6904349e7c5) · [PR #30 green job](https://github.com/danhuupham/leetkob/actions/runs/46424769524/job/141886743825) · [Custom cases](eval/custom-cases/)

| Dataset at 4900c68 (single-submission baseline) | Wrongful deductions | Recall | Unsure | Calls logged | Input tokens | Output tokens | Cost (USD) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Published dev set | 0 | 34/37 (91.9%) | 6/102 (5.9%) | 39 | 33,011 | 4,044 | 0.028638 |
| Custom cases | 0 | 9/10 (90.0%) | 1/24 (4.2%) | 12 | 14,168 | 1,239 | 0.010801 |
| Both datasets | | | | 51 | 47,179 | 5,283 | **0.039439** |

On [PR #31](https://github.com/danhuupham/leetkob/pull/31) (merged to `main` at [`e804441`](https://github.com/danhuupham/leetkob/commit/e80444123c2369b045dd629df29a0c3437a6c37e)), we added `gemini-4-hydrogen` with ordered multi-model failover (`gemini-3.8-flash` → `gemini-3.6-flash` → `gemini-3.5-flash` → `gemini-3.5-flash-lite` → `gemini-3-flash-preview`), problem-grouped CLI batching (`--batch-size 4` with automatic isolated single-submission fallback on G1/G2/timeout), global `401/402/403` key quarantine, and Rule 6 scope refinements. Across both datasets in CI, calls dropped by `70.6%` (`51 → 15`) and cost dropped by `85.6%` (`$0.039439 → $0.005691`). [PR #31 CI run](https://github.com/danhuupham/leetkob/actions/runs/46613932420) · [PR #31 eval-gate job](https://github.com/danhuupham/leetkob/actions/runs/46613932420/job/142525959188) · [Workflow](.github/workflows/ci.yml)

| Dataset at PR #31 (`5a39ebf` / `e804441`) | Wrongful deductions | Recall | Unsure | Calls (`withRequestId`) | Input tokens | Output tokens | Cost (USD) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Published dev set (`leetkob-eval`) | 0 | 35/37 (94.6%) | 1/102 (1.0%) | 11 (11) | 22,084 | 4,603 | 0.004050 |
| Custom cases (`eval/custom-cases`) | 0 | 10/10 (100.0%) | 0/24 (0.0%) | 4 (4) | 10,776 | 1,409 | 0.001641 |
| Both datasets | | | | **15 (15)** | **32,860** | **6,012** | **0.005691** |

CI generates fresh predictions on each PR. Fork PRs use the ordinary `pull_request` event. When GitHub withholds `MODEL_API_KEY`, the job exits `1` before calling the checker so a maintainer must inspect the change before running it on an internal branch.

### Repeatability across same-code dev runs (`5a39ebf` / `e804441`)

Across four passing `leetkob-eval` runs (`102` pairs, `37` labelled violations) on the identical checker code (`5a39ebf` in PR #31 CI and merged `e804441` locally using `--model gemini-4-hydrogen --batch-size 4`), zero wrongful deductions occurred in every run:

| Run on `5a39ebf` / `e804441` | Wrongful | Recall | Unsure | Calls | Models used (ok) | Cost (USD) |
| --- | ---: | ---: | ---: | ---: | --- | ---: |
| PR #31 CI `eval-gate` (`5a39ebf`) | 0 | 35/37 (94.6%) | 1/102 (1.0%) | 11 | Multi-model fallback (`--delay-ms 1500`) | 0.004050 |
| Local `e804441` Run A (`--delay-ms 1500`) | 0 | 37/37 (100.0%) | 0/102 (0.0%) | 16 | `gemini-4-hydrogen` (1 ok + 1 schema fallback), `3.5-flash-lite` (14 ok) | 0.008819 |
| Local `e804441` Run B (`--delay-ms 3000`, saved `run-1`) | 0 | 37/37 (100.0%) | 0/102 (0.0%) | 11 | `4-hydrogen` (3), `3.8-flash` (2), `3.5-flash-lite` (2), `3-flash-preview` (4) | 0.023934 |
| Local `e804441` Run C (`--delay-ms 3000`, saved `run-2`) | 0 | 37/37 (100.0%) | 0/102 (0.0%) | 11 | `3.5-flash-lite` (3), `3-flash-preview` (8) | 0.019123 |

- **Recall range:** `94.6% – 100.0%` (`35/37` to `37/37`).
- **Unsure rate range:** `0.0% – 1.0%` (`0/102` to `1/102`).
- **Pair flips across `102` pairs:** `0/102 (0.0%)` between saved local runs B and C; `2/102 (1.96%)` across all four passing runs (`sort-merge/s09 C2` flipped `pass/violation`/`unsure`, `dynamic-array/s07 C3` flipped `violation`/`pass`).
- *(Free-tier quota observation: back-to-back local runs after heavy testing saturated free-tier per-IP/account RPM on a subsequent local sweep, where `callGeminiModel` failed closed to `unsure` with `0` wrongful deductions rather than guessing.)*

## Where we stop it

**Who pays?** If a TA approves a wrongful deduction of 3 marks on a 10-mark lab worth 30% of the course, the student loses 9 percentage points of the course grade. After publication, the student must appeal and the TA must reopen the mark. A missed violation leaves an undeserved mark in place, while an unsure verdict costs TA review time before publication. [Class brief](docs/reference/BRIEF.md)

**How do we know?** The evaluator compares each `(solution, constraint)` prediction against its label. Across all passing `e804441` runs, the checker flagged zero compliant pairs (`0` wrongful deductions) and caught `35/37` to `37/37` labelled violations (`94.6% – 100.0%` recall), routing any uncertain cases to `unsure`. On student work, G1–G5 guardrails verify JSON schema integrity, line-numbered non-comment citations (`pass` and `violation`), `60s` model timeouts, `$0.50` per-lab cost caps, and stripped model deductions. [Guardrails PR](https://github.com/danhuupham/leetkob/pull/28) · [Guardrail tests](test/unit/guardrails/)

**Where do we stop it?** Only the TA sets and confirms deductions. The server queues every `violation`, every `unsure` verdict, and a cryptographically random `ceil(10%)` sample of counted `pass` verdicts (`selectPassSample` via `crypto.randomInt`). Calling `POST /api/labs/:labId/publish` while any review is pending returns `409 reviews-pending`; enrolled students receive `403` and cross-class TAs receive `404`. Keeping intermediate verdicts private lets the TA catch mistakes before marks become visible without re-reading every compliant submission. [Human gate PR](https://github.com/danhuupham/leetkob/pull/29) · [API tests](test/contract/human-gate.contract.test.js)

For an 80-submission lab with 20 true semantic violations, using overall dev recall `R` as an illustrative bound under the conservative assumption that every miss becomes a `pass`, expected escaping misses per lab are at most `20 × (1 − R) × 0.90`: at `R = 35/37 (94.6%)`, `20 × (1 − 35/37) × 0.90 ≈ 0.97` (or `0.00` at `R = 37/37`; earlier `34/37` gave `≈ 1.46`). Unsure verdicts always reach the TA queue and rounding up `ceil(10%)` catches more in small labs.

## Held-out checker

Allow outbound HTTPS to `generativelanguage.googleapis.com` on TCP port `443` through the grading proxy. From the repository root in a POSIX shell, set `DATA_DIR` to the absolute dataset directory (containing `problems/` and `solutions/` without `labels.jsonl`) and `MARKING_ENV` to the external environment file. `proxyFetch` honors `HTTPS_PROXY` automatically (`HTTP CONNECT` tunnel).

```sh
docker build -f Dockerfile.checker -t leetkob-checker .
docker run --rm --env-file "$MARKING_ENV" -e HTTPS_PROXY \
  -v "$DATA_DIR:/data:ro" leetkob-checker --data /data --out - > predictions.jsonl
```

Verified container and runtime behavior at `e804441`:
- **`node:22.13-bookworm-slim` unit suite:** `60/60` unit tests pass inside Docker Node `22.13.0` (`createAttemptSignal` ref'd `AbortController` timer fixes Node 22 event-loop exit on `AbortSignal.timeout`).
- **Offline container check (`MODEL_OFF=1` on label-free `/data:ro` copy of `eval/custom-cases`):** Exited `0`, wrote `24` predictions (`0` wrongful deductions, `3/3` hard-rule `C1` violations detected).

## Submission status

- **Completed:** Criteria 1 (`eval-gate` CI & PR block proof), 3 (`G1`–`G5` guardrails + mutation kills + Node 22 verification), 4 (Human Gate + random `ceil(10%)` pass audit sample), and 6 (`AI-LOG.md`).
- **Pending target assignment (Criterion 5 — Red-Team):** As of December 1, 2026, the lecturer has not yet posted the assigned target team for peer red-team testing, so the red-team report remains unset (`0/20` self-assessed) and will be added if/when a target is assigned before final `pa4` release tagging.
