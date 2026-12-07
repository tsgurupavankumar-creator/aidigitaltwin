import { spawnSync } from 'node:child_process';

const files = [
  'tests/event-drain-db.test.ts',
  'tests/diagnostic-flow.test.ts',
  'tests/syllabus-version.test.ts',
  'tests/learning-resource.test.ts',
  'tests/learning-resource-http.test.ts',
  'tests/quiz-progress.test.ts',
];

const result = spawnSync(
  process.platform === 'win32' ? 'npx.cmd' : 'npx',
  ['tsx', '--test', ...files],
  {
    cwd: process.cwd(),
    env: { ...process.env, REAL_DB_TESTS: '1' },
    encoding: 'utf8',
  },
);

const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
process.stdout.write(output);

if (result.status !== 0) {
  console.error(`Real-database test verification failed with exit code ${result.status ?? 'unknown'}.`);
  process.exit(result.status || 1);
}

const skipped = [...output.matchAll(/# (?:Subtest: .*|skip:.*)/gi)].filter((match) => /skip/i.test(match[0])).length;
if (skipped > 0) {
  console.error(`Real-database verification found ${skipped} skipped test(s).`);
  process.exit(1);
}

const realDbSubtests = [...output.matchAll(/(?:^|\n)(?:ok|not ok)\s+\d+\s+-\s+.*REAL DB/gi)].length;
console.log(`Real-database verification passed: ${realDbSubtests} REAL DB subtests executed, 0 skipped.`);
