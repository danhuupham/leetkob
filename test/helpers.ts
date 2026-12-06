// Start the slice in-process on a fresh in-memory database.
import type { DatabaseSync } from 'node:sqlite';
import { open } from '../dist/db.js';
import { createApp } from '../dist/app.js';

export interface RequestResult {
  status: number;
  type: string;
  headers: Headers;
  // JSON test responses are inspected dynamically across contract suites.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
}

export interface ClientHandle {
  get: (path: string, extraHeaders?: Record<string, string>) => Promise<RequestResult>;
  post: (
    path: string,
    body?: unknown,
    extraHeaders?: Record<string, string>,
  ) => Promise<RequestResult>;
  postRaw: (
    path: string,
    raw: string,
    extraHeaders?: Record<string, string>,
  ) => Promise<RequestResult>;
}

export interface StartAppHandle {
  as: (user: string | null) => ClientHandle;
  withToken: (rawToken: string | null) => ClientHandle;
  base: string;
  db: DatabaseSync;
  publishedAt: (lab: number) => string | null;
  breakDb: () => void;
  close: () => Promise<void>;
}

export async function startApp(): Promise<StartAppHandle> {
  const db = open();
  const server = createApp(db).listen(0);
  await new Promise<void>((r) => server.once('listening', () => r()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr !== null ? addr.port : 0;
  const base = `http://localhost:${port}`;

  function withHeaders(baseHeaders: Record<string, string>): ClientHandle {
    const call = async (
      method: string,
      path: string,
      body?: unknown,
      extraHeaders: Record<string, string> = {},
      rawBody = false,
    ): Promise<RequestResult> => {
      const headers: Record<string, string> = { ...baseHeaders, ...extraHeaders };
      let payload: string | undefined;
      if (body !== undefined) {
        if (!headers['content-type']) headers['content-type'] = 'application/json';
        payload = rawBody ? String(body) : JSON.stringify(body);
      }
      const res = await fetch(base + path, {
        method,
        headers,
        body: payload,
      });
      const text = await res.text();
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        json = undefined;
      }
      return {
        status: res.status,
        type: res.headers.get('content-type') || '',
        headers: res.headers,
        body: json,
      };
    };

    return {
      get: (path, extraHeaders) => call('GET', path, undefined, extraHeaders),
      post: (path, body, extraHeaders) => call('POST', path, body, extraHeaders, false),
      postRaw: (path, raw, extraHeaders) => call('POST', path, raw, extraHeaders, true),
    };
  }

  function as(user: string | null): ClientHandle {
    const baseHeaders: Record<string, string> = user
      ? { authorization: `Bearer tok-${user.replace('_', '-')}` }
      : {};
    return withHeaders(baseHeaders);
  }

  function withToken(rawToken: string | null): ClientHandle {
    const baseHeaders: Record<string, string> = rawToken
      ? { authorization: `Bearer ${rawToken}` }
      : {};
    return withHeaders(baseHeaders);
  }

  const publishedAt = (lab: number): string | null => {
    const row = db.prepare('SELECT published_at AS t FROM labs WHERE id = ?').get(lab) as
      { t: string | null } | undefined;
    return row ? row.t : null;
  };

  const breakDb = () => {
    db.close();
  };

  return {
    as,
    withToken,
    base,
    db,
    publishedAt,
    breakDb,
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}
