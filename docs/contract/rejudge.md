# Re-judge a Failed Submission Contract

A judge job is attempted at most 3 times. It ends as `failed` when the last attempt raises an error, or when the worker disappears during the last attempt and its lock is more than 60 seconds old. A `failed` job on a counted submission blocks Publish (`409 reviews-pending`) until staff re-judge it.

`POST /api/submissions/:id/rejudge`

- **Auth:** TA of the submission's class or `admin` (`403 forbidden` for enrolled students, `404 not-found` for everyone else and for unknown submissions).
- **Body:** None.
- **Guards:**
  - Lab must not be published (`409 already-published`).
  - The submission's judge job must be `failed` (`409 job-not-failed`).
- **Effect:** Atomically requeues the job with a fresh attempt count and resets the submission to `queued` / `PENDING`. `submitted_at` is unchanged, so the submission stays counted.
- **Response (`202 Accepted`):** `{ "id": number, "status": "queued" }`

Errors use RFC 9457 `application/problem+json`.
