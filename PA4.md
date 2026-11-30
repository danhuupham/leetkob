# PA4 evidence · LeeTKOB

## Eval gate

[PR #30](https://github.com/danhuupham/leetkob/pull/30) was blocked when recall fell to 30/37 (81.1%). The fix changed the checker, CLI and configuration. The 12 custom solutions and their 24 labelled pairs were already committed. [Failed job](https://github.com/danhuupham/leetkob/actions/runs/46422688041/job/141861620925) · [Fix 4900c68](https://github.com/danhuupham/leetkob/commit/4900c6829c5f6f1f79178314a6dae6904349e7c5) · [Custom cases](eval/custom-cases/)

| Dataset at 4900c68 | Wrongful deductions | Recall | Unsure | Calls logged | Input tokens | Output tokens | Cost (USD) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Published dev set | 0 | 34/37 (91.9%) | 6/102 (5.9%) | 39 | 33,011 | 4,044 | 0.028638 |
| Custom cases | 0 | 9/10 (90.0%) | 1/24 (4.2%) | 12 | 14,168 | 1,239 | 0.010801 |
| Both datasets | | | | 51 | 47,179 | 5,283 | **0.039439** |

CI generates fresh predictions on each PR. Fork PRs use the ordinary pull_request event. When GitHub withholds the model secret, the job exits 1 before calling the checker. A maintainer must inspect the change before running it on an internal branch. [Successful job and telemetry](https://github.com/danhuupham/leetkob/actions/runs/46424769524/job/141886743825) · [Workflow](.github/workflows/ci.yml)

The subsequent dev run on main at `3a81c5e` failed with 1 wrongful deduction, 27/37 recall (73.0%) and 17/102 unsure (16.7%). The PR and main results are from different commits. The final candidate still needs three same-commit runs to measure repeatability. [Main CI failure](https://github.com/danhuupham/leetkob/actions/runs/46431541582)

## Where we stop it

**Who pays?** If a TA approves a wrongful deduction of 3 marks on a 10-mark lab worth 30% of the course, the student loses 9 percentage points of the course grade. After publication, the student must appeal and the TA must reopen the mark. A missed violation leaves an undeserved mark in place. An unsure verdict costs TA review time before publication. [Class brief](docs/reference/BRIEF.md)

**How do we know?** The evaluator compares each solution–constraint prediction with its label. In the green dev run, the checker flagged zero compliant pairs and caught 34 of 37 labelled violations. On student work, the TA checks the cited source lines for each flagged verdict and audits a server-drawn random sample of passes. [Guardrails PR](https://github.com/danhuupham/leetkob/pull/28) · [Guardrail tests](test/unit/guardrails/)

**Where do we stop it?** The TA sets the deduction. The API queues every violation, every unsure verdict and a random 10% of counted passes, rounded up. Calling `POST /api/labs/:labId/publish` with a pending review returns `409 reviews-pending`. An enrolled student receives 403 and a TA from another class receives 404. Publish is the point where a student sees a mark. Keeping intermediate verdicts private lets the TA correct errors there while limiting the time spent rereading compliant work. [Human gate PR](https://github.com/danhuupham/leetkob/pull/29) · [API tests](test/contract/human-gate.contract.test.js)

For an 80-submission lab with 20 true semantic violations, use the observed overall dev recall as an illustrative estimate for semantic recall. If every miss becomes a pass, the expected number escaping review is at most `20 × (1 − 34/37) × 0.90 ≈ 1.46` per lab. Misses marked unsure always reach the TA, and rounding the sample up can catch more. The actual number depends on the lab and the sample.

## Held-out checker

Allow outbound HTTPS to `generativelanguage.googleapis.com` on TCP port 443 through the grading proxy. From the repository root in a POSIX shell, set DATA_DIR to the absolute dataset directory and MARKING_ENV to the external environment file. Set HTTPS_PROXY in the grading environment.

```sh
docker build -f Dockerfile.checker -t leetkob-checker .
docker run --rm --env-file "$MARKING_ENV" -e HTTPS_PROXY \
  -v "$DATA_DIR:/data:ro" leetkob-checker --data /data --out - > predictions.jsonl
```

## Evidence pending for submission

The local checker includes calibration at `2e3ea1b` and pass-citation validation at `ba64bcf`. Three completed live runs on the same release candidate are still needed to measure changed verdicts across the 102 pairs and the recall and unsure ranges. As of November 30 the lecturer has yet to announce the red-team target. The assigned-team report and release tag run remain pending. [Tag CI listing](https://github.com/danhuupham/leetkob/actions?query=branch%3Apa4)
