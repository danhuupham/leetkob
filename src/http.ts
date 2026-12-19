// Zero-framework HTTP helpers, route matching, and safe static asset serving.
import { existsSync, readFileSync, statSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, resolve, sep } from 'node:path';
import type { RouteEntry, RouteHandler } from './types.js';

export type { RouteEntry, RouteHandler };

const PROBLEM_BASE = 'https://leetkob.example/problems/';
const SUBMISSION_ID_SYM = Symbol('leetkob.submissionId');

/** Associates a submission ID with an active HTTP response for structured log and trace correlation. */
export function tagResponseSubmissionId(res: ServerResponse, submissionId: number): void {
  if (Number.isInteger(submissionId) && submissionId > 0) {
    (res as unknown as Record<symbol, number>)[SUBMISSION_ID_SYM] = submissionId;
  }
}

/** Reads the submission ID attached to an HTTP response, if any. */
export function getResponseSubmissionId(res: ServerResponse): number | null {
  const val = (res as unknown as Record<symbol, unknown>)[SUBMISSION_ID_SYM];
  return typeof val === 'number' && Number.isInteger(val) && val > 0 ? val : null;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

export function send(
  res: ServerResponse,
  status: number,
  body: unknown,
  extraHeaders: Record<string, string> = {},
): void {
  res.writeHead(status, { 'content-type': 'application/json', ...extraHeaders });
  res.end(JSON.stringify(body));
}

/** RFC 9457 problem details response. */
export function problem(
  res: ServerResponse,
  status: number,
  slug: string,
  title: string,
  extra: Record<string, unknown> = {},
  extraHeaders: Record<string, string> = {},
): void {
  const detail = typeof extra.detail === 'string' ? extra.detail : title;
  res.writeHead(status, { 'content-type': 'application/problem+json', ...extraHeaders });
  res.end(JSON.stringify({ type: PROBLEM_BASE + slug, title, status, detail, ...extra }));
}

export async function readJson(req: IncomingMessage): Promise<Record<string, any> | null> {
  let raw = '';
  let bytes = 0;
  let tooLarge = false;
  const maxBytes = 1_048_576;
  for await (const chunk of req) {
    if (tooLarge) continue;
    const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    bytes += part.length;
    if (bytes > maxBytes) {
      tooLarge = true;
      raw = '';
      continue;
    }
    raw += part.toString('utf8');
  }
  if (tooLarge) return { __payloadTooLarge: true };
  if (!raw.trim()) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { __nonObjectJson: true };
    }
    return parsed as Record<string, any>;
  } catch {
    return null;
  }
}

/** Reads a JSON object request body, sending a 400/413 problem response on failure. */
export async function readJsonObject(
  req: IncomingMessage,
  res: ServerResponse,
): Promise<Record<string, any> | null> {
  const body = await readJson(req);
  if (body === null) {
    problem(res, 400, 'invalid-json', 'Malformed JSON body');
    return null;
  }
  if (body.__payloadTooLarge) {
    problem(res, 413, 'payload-too-large', 'Request body too large');
    return null;
  }
  if (body.__nonObjectJson) {
    problem(res, 400, 'validation', 'Request body must be a JSON object');
    return null;
  }
  return body;
}

/**
 * Matches a request method and URL pathname against registered `[method, pattern, handler]` entries.
 * Runs before authentication so unknown `/api/*` routes return `404 not-found` per contract §4.3.
 */
export function matchRoute(
  method: string | undefined,
  pathname: string,
  routes: RouteEntry[],
): { handler: RouteHandler; params: Record<string, string> } | null {
  const actual = pathname.split('/').filter(Boolean);
  for (const [routeMethod, pattern, handler] of routes) {
    if (routeMethod !== method) continue;
    const expected = pattern.split('/').filter(Boolean);
    if (expected.length !== actual.length) continue;

    const params: Record<string, string> = {};
    let matched = true;
    for (let i = 0; i < expected.length; i += 1) {
      const seg = expected[i];
      if (seg.startsWith(':')) {
        try {
          params[seg.slice(1)] = decodeURIComponent(actual[i]);
        } catch {
          matched = false;
          break;
        }
      } else if (seg !== actual[i]) {
        matched = false;
        break;
      }
    }
    if (matched) return { handler, params };
  }
  return null;
}

/** Safely serves static files from `publicDir`, blocking path traversal outside `publicDir`. */
export function serveStatic(
  publicDir: string,
  pathname: string,
  res: ServerResponse,
  headOnly = false,
): boolean {
  const root = resolve(publicDir);
  const rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  const candidate = resolve(root, rel);
  if (candidate !== root && !candidate.startsWith(root + sep)) return false;
  if (!existsSync(candidate) || !statSync(candidate).isFile()) return false;

  const contentType = MIME_TYPES[extname(candidate)] || 'application/octet-stream';
  const body = readFileSync(candidate);
  res.writeHead(200, {
    'content-type': contentType,
    'content-length': String(body.length),
  });
  res.end(headOnly ? undefined : body);
  return true;
}
