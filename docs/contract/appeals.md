# Appeals & Grade Adjustment Contract (PA#5)

All responses use `application/json` on success and RFC 9457 `application/problem+json` (`https://leetkob.example/problems/<slug>`) on error.

## 1. File a Student Grade Appeal
`POST /api/submissions/:id/appeals`

- **Auth:** Submission owner (`student` role) only. Class staff receive `403 forbidden`; cross-class users receive `404 not-found`.
- **Body:** `{ "reason": string }` (trimmed, 1..2000 characters).
- **Guards:**
  - Lab must already be published (`409 not-published`).
  - Submission must be the student's counted submission for the lab (`409 not-counted`).
  - Current UTC time must be within 7 days of `labs.published_at` (`409 appeal-window-closed`).
  - At most one appeal per submission (`409 appeal-already-exists`).
- **Response (`201 Created`):**
  `{ "id": number, "submissionId": number, "labId": number, "studentId": number, "reason": string, "status": "open", "createdAt": string }`

## 2. List Lab Appeals (Staff)
`GET /api/labs/:labId/appeals`

- **Auth:** TA of the lab's class or `admin` (`403 forbidden` for enrolled students, `404 not-found` for cross-class users).
- **Response (`200 OK`):**
  `{ "labId": number, "appeals": Array<{ id, submissionId, labId, studentId, student, reason, status, decisionReason, decidedBy, decidedAt, createdAt, currentMark, hasManualMark, deductions, manualReason }> }`

  `deductions` lists the deductions currently applied: `Array<{ constraintCode, text, deduction }>`. `hasManualMark` is `true` when `submissions.manual_mark` is set, meaning upholding an appeal requires an explicit `newMark`.

## 3. Decide an Appeal (Staff)
`POST /api/appeals/:appealId/decision`

- **Auth:** TA of the appeal's class or `admin`.
- **Body:** `{ "decision": "uphold" | "dismiss", "reason": string, "removeConstraints"?: string[], "newMark"?: number }`. `removeConstraints` (codes of confirmed deductions) and `newMark` (in `[0, 10]`) are only valid with `"uphold"`.
- **Upholding must update the grade (`FAQ-13`):** `"uphold"` requires `removeConstraints`, `newMark`, or both. If the mark was already set manually, `newMark` is required. Otherwise `400 validation`, and the appeal stays open.
- **Guards:** Appeal must currently have `status === "open"` (`409 appeal-already-decided`).
- **Effect:** Atomically updates `appeals`. On `"uphold"`, each code in `removeConstraints` stops being a deduction (`ta_decision = 'pass'`, with a `verdict_audit_logs` row). The mark becomes `newMark` if given (stored in `submissions.manual_mark`), otherwise it is recalculated from the remaining deductions. An immutable `grade_adjustments` row records the old and new mark.

## 4. Direct Manual Mark Adjustment (Staff)
`POST /api/submissions/:id/adjust-mark`

- **Auth:** TA of the submission's class or `admin`.
- **Body:** `{ "mark": number, "reason": string }` (`mark` in `[0, 10]`).
- **Guards:** Lab must be published (`409 not-published`).
- **Effect:** Updates `submissions.manual_mark` & `submissions.manual_reason` and records a `grade_adjustments` row.
