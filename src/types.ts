import type { IncomingMessage, ServerResponse } from 'node:http';
import type { DatabaseSync } from 'node:sqlite';

export type UserRole = 'admin' | 'ta' | 'student';

export interface AuthUser {
  id: number;
  name: string;
  role: UserRole;
  email?: string | null;
}

export interface AuthContext {
  whoIs: (req: IncomingMessage) => AuthUser | undefined;
  requireAuth: (req: IncomingMessage, res: ServerResponse) => AuthUser | null;
  isStaff: (me: AuthUser, classId: number) => boolean;
  isEnrolled: (me: AuthUser, classId: number) => boolean;
}

export type RouteHandler = (
  req: IncomingMessage,
  res: ServerResponse,
  params: Record<string, string>,
) => Promise<void> | void;

export type RouteEntry = [string, string, RouteHandler];

export interface EvidenceLine {
  line: number;
  text: string;
}

export interface SeedUser {
  id: number;
  name: string;
  role: UserRole;
  token: string;
  email: string;
}

export type DbHandle = DatabaseSync;
