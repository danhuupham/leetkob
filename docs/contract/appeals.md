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
  `{ "labId": number, "appeals": Array<{ id, submissionId, labId, studentId, student, reason, status, decisionReason, decidedBy, decidedAt, createdAt, currentMark, manualReason }> }`

## 3. Decide an Appeal (Staff)
`POST /api/appeals/:appealId/decision`

- **Auth:** TA of the appeal's class or `admin`.
- **Body:** `{ "decision": "uphold" | "dismiss", "reason": string, "newMark"?: number }` (`newMark` in `[0, 10]`, only valid with `"uphold"`).
- **Guards:** Appeal must currently have `status === "open"` (`409 appeal-already-decided`).
- **Effect:** Updates `appeals`, and if `"uphold"` includes `newMark`, atomically sets `submissions.manual_mark`, `submissions.manual_reason`, and writes an immutable `grade_adjustments` audit row.

## 4. Direct Manual Mark Adjustment (Staff)
`POST /api/submissions/:id/adjust-mark`

- **Auth:** TA of the submission's class or `admin`.
- **Body:** `{ "mark": number, "reason": string }` (`mark` in `[0, 10]`).
- **Guards:** Lab must be published (`409 not-published`).
- **Effect:** Updates `submissions.manual_mark` & `submissions.manual_reason` and records a `grade_adjustments` row.
