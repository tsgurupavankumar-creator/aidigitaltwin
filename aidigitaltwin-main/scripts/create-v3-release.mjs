import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const root = process.cwd();
const parent = path.dirname(root);
const staging = path.join(parent, '.ai-twin-v3-release-staging');
const zipPath = path.join(parent, 'AI_Academic_Digital_Twin_v3.zip');

rmSync(staging, { recursive: true, force: true });
rmSync(zipPath, { force: true });
mkdirSync(staging, { recursive: true });

const excludedDirs = new Set(['node_modules', '.next', '.git', '.venv', '__pycache__', '.pytest_cache', 'coverage', 'playwright-report', 'test-results']);
const excludedFiles = new Set(['.env', '.env.local', 'AI_Academic_Digital_Twin_v3.zip']);

function copyFiltered(source, destination) {
  if (!existsSync(source)) return;
  const entries = readdirSync(source, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (excludedDirs.has(entry.name)) continue;
      mkdirSync(path.join(destination, entry.name), { recursive: true });
      copyFiltered(path.join(source, entry.name), path.join(destination, entry.name));
    } else {
      if (excludedFiles.has(entry.name)) continue;
      if (/\.env(?:\.|$)/.test(entry.name) && entry.name !== '.env.example') continue;
      if (/\.backup|\.quota-backup|\.zip$/i.test(entry.name)) continue;
      cpSync(path.join(source, entry.name), path.join(destination, entry.name));
    }
  }
}

copyFiltered(root, staging);

if (process.platform === 'win32') {
  const script = `$items = Get-ChildItem -LiteralPath '${staging.replaceAll("'", "''")}' -Force | Select-Object -ExpandProperty FullName; Compress-Archive -LiteralPath $items -DestinationPath '${zipPath.replaceAll("'", "''")}' -Force`;
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' });
  if (result.status !== 0) {
    process.stderr.write(result.stdout ?? '');
    process.stderr.write(result.stderr ?? '');
    process.exit(result.status || 1);
  }
} else {
  const result = spawnSync('tar', ['-a', '-c', '-f', zipPath, '-C', staging, '.'], { encoding: 'utf8' });
  if (result.status !== 0) {
    process.stderr.write(result.stderr ?? '');
    process.exit(result.status || 1);
  }
}

const required = ['README.md', 'package.json', '.env.example', 'prisma/schema.prisma', 'prisma/migrations', 'ml/requirements.txt', 'ml/models', 'docs/FINAL_V3_RELEASE_REPORT.md'];
const missing = required.filter((item) => !existsSync(path.join(staging, item)));
if (missing.length) {
  console.error(`Release staging missing required files: ${missing.join(', ')}`);
  process.exit(1);
}

const zip = readFileSync(zipPath);
const sha256 = createHash('sha256').update(zip).digest('hex');
writeFileSync(path.join(parent, 'AI_Academic_Digital_Twin_v3.SHA256.txt'), `${sha256}  AI_Academic_Digital_Twin_v3.zip\n`);

rmSync(zipPath, { force: true });
if (process.platform === 'win32') {
  const script = `$items = Get-ChildItem -LiteralPath '${staging.replaceAll("'", "''")}' -Force | Select-Object -ExpandProperty FullName; Compress-Archive -LiteralPath $items -DestinationPath '${zipPath.replaceAll("'", "''")}' -Force`;
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { encoding: 'utf8' });
  if (result.status !== 0) process.exit(result.status || 1);
} else {
  const result = spawnSync('tar', ['-a', '-c', '-f', zipPath, '-C', staging, '.'], { encoding: 'utf8' });
  if (result.status !== 0) process.exit(result.status || 1);
}

const finalZip = readFileSync(zipPath);
const finalSha256 = createHash('sha256').update(finalZip).digest('hex');
writeFileSync(path.join(parent, 'AI_Academic_Digital_Twin_v3.SHA256.txt'), `${finalSha256}  AI_Academic_Digital_Twin_v3.zip\n`);

rmSync(staging, { recursive: true, force: true });
console.log(`Created ${zipPath}`);
console.log(`SHA-256 ${finalSha256}`);
