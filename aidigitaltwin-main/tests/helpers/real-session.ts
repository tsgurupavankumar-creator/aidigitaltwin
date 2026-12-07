/**
 * Real authentication for in-process route tests against the scratch database.
 *
 * Only Next's request cookie jar (`next/headers`) is replaced, because route handlers are called
 * directly instead of through an HTTP server. Everything after that is production code: the cookie
 * holds a genuinely signed JWT, its sha256 is stored in a real `Session` row exactly as login does,
 * and getAuthSession / requireRole / requireEnrolledStudent / requireOwnCourse then verify the
 * signature, the live session row, the account status and enrolment/ownership in PostgreSQL.
 *
 * Call installRealSession() BEFORE requiring any route or auth module.
 */
import { createHash } from 'node:crypto';
import type { PrismaClient } from '@prisma/client';

type CookieValue = { name: string; value: string } | undefined;
const jar: { token?: string } = {};

export function installRealSession() {
  const id = require.resolve('next/headers');
  const exports = {
    cookies: async () => ({
      get: (name: string): CookieValue => (name === 'ai_twin_session' && jar.token ? { name, value: jar.token } : undefined),
      set: () => undefined,
      delete: () => undefined,
    }),
    headers: async () => new Headers(),
  };
  require.cache[id] = { id, filename: id, loaded: true, exports, children: [], paths: [], path: '' } as unknown as NodeJS.Module;

  const sessionIds: string[] = [];
  return {
    /** Signs in as an existing user: real JWT + real Session row. */
    async signIn(db: PrismaClient, userId: string) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const { signToken } = require('../../src/lib/auth/jwt') as typeof import('../../src/lib/auth/jwt');
      const user = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, role: true, email: true } });
      const token = await signToken({ userId: user.id, role: user.role, email: user.email });
      const row = await db.session.create({
        data: { userId: user.id, tokenHash: createHash('sha256').update(token).digest('hex'), expiresAt: new Date(Date.now() + 3_600_000) },
        select: { id: true },
      });
      sessionIds.push(row.id);
      jar.token = token;
      return token;
    },
    signOut() { jar.token = undefined; },
    /** Removes the Session rows this helper created. */
    async cleanup(db: PrismaClient) {
      jar.token = undefined;
      if (sessionIds.length) await db.session.deleteMany({ where: { id: { in: sessionIds } } });
    },
  };
}

/** A JSON request for calling a route handler directly. */
export function jsonRequest(url: string, method: string, body?: unknown) {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { NextRequest } = require('next/server') as typeof import('next/server');
  return new NextRequest(new URL(url, 'http://localhost'), {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
