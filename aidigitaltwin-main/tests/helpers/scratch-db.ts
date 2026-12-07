import { PrismaClient } from '@prisma/client';

/** Prevent accidental destructive integration-test writes to a remote Neon or production database. */
export function scratchConfig(): { enabled: true; url: string } | { enabled: false; reason: string } {
  const url = process.env.DATABASE_URL;
  if (!url) {
    if (process.env.REAL_DB_TESTS === '1') throw Error('REAL_DB_TESTS=1 requires DATABASE_URL');
    return { enabled: false, reason: 'DATABASE_URL is not set; scratch PostgreSQL is unavailable' };
  }
  try {
    const parsed = new URL(url);
    if (!['127.0.0.1', 'localhost'].includes(parsed.hostname) || parsed.port !== '55432' || parsed.pathname !== '/academic_twin_acceptance') {
      if (process.env.REAL_DB_TESTS === '1') throw Error('REAL_DB_TESTS=1 requires localhost:55432/academic_twin_acceptance');
      return { enabled: false, reason: 'Not running destructive DB tests: DATABASE_URL must target localhost:55432/academic_twin_acceptance' };
    }
    return { enabled: true, url };
  } catch { return { enabled: false, reason: 'DATABASE_URL is invalid' }; }
}

export async function scratchDb(): Promise<PrismaClient> {
  const config = scratchConfig();
  if (!config.enabled) throw Error(config.reason);
  const db = new PrismaClient();
  await db.$connect();
  const [identity] = await db.$queryRaw<Array<{ database: string }>>`SELECT current_database() AS database`;
  if (identity.database !== 'academic_twin_acceptance') {
    await db.$disconnect();
    throw Error('Wrong database identity; refusing to run integration tests');
  }
  return db;
}

export async function seededStudentAndCourse(db: PrismaClient) {
  const enrolled = await db.enrollment.findFirst({ select: { studentId: true, courseId: true }, orderBy: { createdAt: 'asc' } });
  if (!enrolled) throw Error('Scratch database has no seeded student enrollment');
  return enrolled;
}
