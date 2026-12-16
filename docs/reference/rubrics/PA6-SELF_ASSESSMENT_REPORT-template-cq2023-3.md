<!-- Mẫu tự đánh giá PA#6 cho lớp CQ2023/3 (LeeTKOB), soạn 11/12/2026 theo thang thầy chốt 11/12 (build 60 + LLM workflow 40); chưa phát, đính kèm Assignment PA#6 khi đăng. Trọng số F1–F11 chép từ rubric rubrics/pa6-individual-oral.md — sửa một chỗ thì sửa cả rubric, phiếu chấm và lịch mốc. -->

# PA#6 — `SELF_ASSESSMENT_REPORT.pdf` template · CQ2023/3 · LeeTKOB

One file per team, named `SELF_ASSESSMENT_REPORT.pdf`, committed to the root of your repository; one
member posts the link to that commit on the PA#6 Assignment by **Tuesday, January 5, 2027, 22:00**. Fill in the template below, put your student IDs in its first line, then **export it to PDF** and name the file `SELF_ASSESSMENT_REPORT.pdf` (for example from the Markdown preview of your editor with a Markdown-to-PDF extension, or by pasting it into a document and saving as PDF). Check that the tables are still tables in the PDF.

The examiners open this file at the start of your slot and go through it row by row: **they accept
each claim you can show on the projector, and correct the ones you cannot**, with the reason
written down. A row you cannot show in the slot is treated as claimed and not done.

## An example row

| # | Feature | Max | Points |
|---|---|---|---|
| F4 | The sandbox | 8 | 4 |

## Rules

- **Points per feature:** Full = the whole weight; Partial = half; None = 0. *Full* means it works
  through the real back end, in the role's own signed-in window, and the data survives a reload.
  A rule of the feature that the screen enforces but the API does not makes it Partial.
- **You may keep improving the project until your slot**: we score the version you demo. If it improved after you handed in this file, tell the examiners at the start of the slot which rows changed.
- **Be ready to show every row you claim in the slot.** The build is checked in the demo on your
  deployment; for each workflow row, have the commit, file and line, test run, CI run or
  `AI-LOG.md` entry ready to open at the commit you demo. "We did this" is not evidence.
- **Section 1 sets each member's share** of the team mark: your mark is
  `min(100, team mark × min(1.2, n × c / 100, the cap of your oral level))`, where `n` is the number
  of members and `c` your share; a share within 5 points of an equal split counts as equal. A member
  who disagrees with section 1 emails the lecturer before the deadline.
- **Honesty adjustment** on the team mark, as in every assignment: the gap is `team total you claim −
  team mark`. Within ±10: none. +11 to +20: −3. +21 to +30: −6. More than +30: −10. −21 or worse: −3.
  No `SELF_ASSESSMENT_REPORT.pdf`: −10, and the team splits the mark equally.

---

**Copy everything below this line, fill it in, and export it to `SELF_ASSESSMENT_REPORT.pdf`.**

---

# Self-assessment — PA#6 — StudentID1-StudentID2-StudentID3

Team total we claim: **__ / 100** (build + workflow)

## 1. Who did what

| Student ID | Full name | Share (%) | What this member did (commits, files, log entries) |
|---|---|---|---|
| | | | |
| | | | |
| | | | |

Total: 100. Every member has read this file and agrees with it.

## 2. The final build — 60

| # | Feature | Max | Points |
|---|---|---|---|
| F1 | Accounts, roles and classes | 4 |  |
| F2 | A lab with tests and constraints | 4 |  |
| F3 | Submit and judge, in real time | 7 |  |
| F4 | The sandbox | 8 |  |
| F5 | Hard rules first | 6 |  |
| F6 | The model judges the semantic constraints | 6 |  |
| F7 | Guardrails on the model's output | 6 |  |
| F8 | The review queue and Publish | 6 |  |
| F9 | Published marks and appeals | 4 |  |
| F10 | The checker command and the eval gate | 5 |  |
| F11 | Logs, metrics and traces | 4 |  |
| | **Build total** | **60** | |

## 3. Our LLM workflow — 40

### W1. One real change, through the whole workflow — 16
The change we present: *(the feature or bug fix, with its commits)*

| # | What we show | Max | Points |
|---|---|---|---|
| W1.1 | The brief we gave the assistant: goal, constraints (files it may touch, tests it must not edit), how we knew it was done | 4 |  |
| W1.2 | The commit before the handoff, so `git diff` isolates what the assistant changed | 2 |  |
| W1.3 | The check that ran after the assistant's change (tests, CI, script) and its result | 4 |  |
| W1.4 | What we changed or rejected in the assistant's code, and why | 4 |  |
| W1.5 | The `AI-LOG.md` entry for this change (*Changed / Rejected*), matching the commits | 2 |  |

### W2. Checks that catch the assistant — 12

| # | What we show | Max | Points |
|---|---|---|---|
| W2.1 | The test run of the commit you demo (CI run or saved log), green — or which tests are red and why | 4 |  |
| W2.2 | One time a check went red because of the assistant, and the commit that fixed it | 4 |  |
| W2.3 | How we stop the assistant editing the tests to make them pass (a rule, a diff check, a CI step, or a time we caught it) | 4 |  |

### W3. Our instructions to the assistant — 6

| # | What we show | Max | Points |
|---|---|---|---|
| W3.1 | Our instructions file (`CLAUDE.md`, rules file, brief template), specific to this project | 2 |  |
| W3.2 | A change to that file after an incident, with the commit | 2 |  |
| W3.3 | One line in that file that prevented a later mistake | 2 |  |

### W4. Decisions we kept for ourselves — 6

| # | What we show | Max | Points |
|---|---|---|---|
| W4.1 | Real *Changed / Rejected* lines in `AI-LOG.md`, matching commits | 2 |  |
| W4.2 | One human gate: a part the assistant was not allowed to decide (roles, database migration, payment, secrets), and who approved it | 2 |  |
| W4.3 | One task we chose not to give the assistant (`Tool: none`), and why | 2 |  |

| Part | Max | Points |
|---|---|---|
| Build total | 60 | |
| Workflow total (W1–W4) | 40 | |
| **Team total** | **100** | |

## 4. What does not work yet
*(Be frank: this is checked against the demo.)*
