// Real-time Server-Sent Events stream for submission judge progress.
import type { DatabaseSync } from 'node:sqlite';
import { parsePositiveInt } from '../auth.js';
import { problem, tagResponseSubmissionId, type RouteEntry } from '../http.js';
import type { AuthContext } from '../types.js';

const POLL_MS = 500;
const HEARTBEAT_MS = 15_000;
const MAX_STREAM_MS = 120_000;

interface SubmissionStatusRow {
  id: number;
  lab_id: number;
  student_id: number;
  class_id: number;
  judge_status: string;
  job_status: string | null;
  test_verdict: string;
  test_results_json: string;
  submitted_at: string;
}

function parseResults(raw: string): unknown[] {
  try {
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function createEventRoutes(db: DatabaseSync, auth: AuthContext): RouteEntry[] {
  const q = {
    findStatus: db.prepare(`
      SELECT s.id, s.lab_id, s.student_id, l.class_id, s.judge_status,
             j.status AS job_status, s.test_verdict, s.test_results_json, s.submitted_at
      FROM submissions s
      JOIN labs l ON l.id = s.lab_id
      LEFT JOIN judge_jobs j ON j.submission_id = s.id
      WHERE s.id = ?
    `),
  };

  return [
    [
      'GET',
      '/api/submissions/:id/events',
      (req, res, params) => {
        const me = auth.requireAuth(req, res);
        if (!me) return;

        const submissionId = parsePositiveInt(params.id);
        if (submissionId === null) {
          return problem(res, 404, 'not-found', 'No such submission');
        }
        tagResponseSubmissionId(res, submissionId);

        const initial = q.findStatus.get(submissionId) as SubmissionStatusRow | undefined;
        if (!initial) {
          return problem(res, 404, 'not-found', 'No such submission');
        }

        const classId = Number(initial.class_id);
        const studentId = Number(initial.student_id);
        const isOwner = me.role === 'student' && me.id === studentId;
        const isClassStaff = me.role !== 'student' && auth.isStaff(me, classId);
        if (!isOwner && !isClassStaff) {
          return problem(res, 404, 'not-found', 'No such submission');
        }

        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-cache, no-transform',
          connection: 'keep-alive',
          'x-accel-buffering': 'no',
        });

        const toPayload = (row: SubmissionStatusRow) => ({
          id: Number(row.id),
          labId: Number(row.lab_id),
          judgeStatus: row.judge_status,
          status: row.judge_status,
          jobStatus: row.job_status ?? null,
          testVerdict: row.test_verdict,
          testResults: parseResults(row.test_results_json),
          submittedAt: row.submitted_at,
        });

        const isTerminal = (row: SubmissionStatusRow) =>
          row.judge_status === 'done' || row.job_status === 'failed';

        const sendEvent = (eventName: string, data: unknown) => {
          if (res.writableEnded) return;
          res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
        };

        let lastFingerprint = JSON.stringify([
          initial.judge_status,
          initial.job_status,
          initial.test_verdict,
          initial.test_results_json,
        ]);
        sendEvent('status', toPayload(initial));

        if (isTerminal(initial)) {
          sendEvent('done', toPayload(initial));
          res.end();
          return;
        }

        let closed = false;
        let pollTimer: ReturnType<typeof setInterval> | null = null;
        let pingTimer: ReturnType<typeof setInterval> | null = null;
        let maxTimer: ReturnType<typeof setTimeout> | null = null;

        const cleanup = () => {
          if (closed) return;
          closed = true;
          if (pollTimer !== null) clearInterval(pollTimer);
          if (pingTimer !== null) clearInterval(pingTimer);
          if (maxTimer !== null) clearTimeout(maxTimer);
          if (!res.writableEnded) res.end();
        };

        req.on('close', cleanup);
        res.on('close', cleanup);

        pollTimer = setInterval(() => {
          if (closed) return;
          try {
            const current = q.findStatus.get(submissionId) as SubmissionStatusRow | undefined;
            if (!current) {
              cleanup();
              return;
            }
            const fp = JSON.stringify([
              current.judge_status,
              current.job_status,
              current.test_verdict,
              current.test_results_json,
            ]);
            if (fp !== lastFingerprint) {
              lastFingerprint = fp;
              sendEvent('status', toPayload(current));
            }
            if (isTerminal(current)) {
              sendEvent('done', toPayload(current));
              cleanup();
            }
          } catch {
            cleanup();
          }
        }, POLL_MS);

        pingTimer = setInterval(() => {
          if (!closed && !res.writableEnded) {
            res.write(': ping\n\n');
          }
        }, HEARTBEAT_MS);

        maxTimer = setTimeout(() => {
          if (!closed) {
            sendEvent('timeout', { id: submissionId });
            cleanup();
          }
        }, MAX_STREAM_MS);

        pollTimer.unref?.();
        pingTimer.unref?.();
        maxTimer.unref?.();
      },
    ],
  ];
}
