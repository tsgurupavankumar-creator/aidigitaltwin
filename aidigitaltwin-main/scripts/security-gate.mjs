import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve('src');
const forbiddenHtmlSinks = [
  /dangerouslySetInnerHTML\s*[=:]/,
  /\.innerHTML\s*=/,
  /document\.write\s*\(/,
];

async function files(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const paths = [];
  for (const entry of entries) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) paths.push(...await files(target));
    else if (/\.(ts|tsx|js|jsx)$/.test(entry.name)) paths.push(target);
  }
  return paths;
}

const violations = [];
for (const file of await files(root)) {
  const content = await readFile(file, 'utf8');
  const safeUrlVariables = new Set(
    [...content.matchAll(/\b(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*safeExternalUrl\s*\(/g)]
      .map((match) => match[1]),
  );
  forbiddenHtmlSinks.forEach((pattern) => {
    const hardcodedCsrfBootstrap = pattern.source.startsWith('dangerouslySetInnerHTML') &&
      file.endsWith(`${path.sep}app${path.sep}layout.tsx`) &&
      content.includes("__html: \"fetch('/api/auth/csrf'");
    if (pattern.test(content) && !hardcodedCsrfBootstrap) {
      violations.push(`${path.relative(process.cwd(), file)}: forbidden sink matched ${pattern}`);
    }
  });

  for (const match of content.matchAll(/\b(?:href|src)\s*=\s*\{([^}]+)\}/gi)) {
    const expression = match[1].trim();
    if (/^safeExternalUrl\s*\(/.test(expression)) continue;
    const directUntrustedUrl = /\.(?:url|link)\b/i.test(expression)
      || [...expression.matchAll(/\b[A-Za-z_$][\w$]*\b/g)]
        .some(([identifier]) => /(?:url|link)$/i.test(identifier) && !safeUrlVariables.has(identifier));
    if (directUntrustedUrl) {
      violations.push(`${path.relative(process.cwd(), file)}: dynamic URL attribute must use safeExternalUrl or a variable assigned by it`);
    }
    if (/escapeHtml\s*\(/.test(expression)) {
      violations.push(`${path.relative(process.cwd(), file)}: escapeHtml is for HTML text, not URL validation`);
    }
  }
}

// ---- Committed-secret scan -------------------------------------------------------------
// Real credentials must never sit in the repository (including .env.example). The local .env is
// git-ignored and skipped here.
const repoRoot = process.cwd();
const skipDirs = new Set(['node_modules', '.next', '.git', '.venv', 'venv', '__pycache__', 'data', 'test-results', 'playwright-report']);
const textFile = /\.(?:ts|tsx|js|jsx|mjs|cjs|json|md|txt|py|ya?ml|toml|sql|bat|ps1|sh|example)$/i;
async function repoFiles(directory) {
  const entries = await readdir(directory, { withFileTypes: true });
  const out = [];
  for (const entry of entries) {
    const target = path.join(directory, entry.name);
    if (entry.isDirectory()) { if (!skipDirs.has(entry.name)) out.push(...await repoFiles(target)); }
    else if (entry.name !== '.env' && !entry.name.startsWith('.env.local') && (textFile.test(entry.name) || entry.name === '.env.example')) out.push(target);
  }
  return out;
}
const secretPatterns = [
  [/\bgsk_[A-Za-z0-9]{40,}\b/, 'Groq API key'],
  [/\bsk-(?:proj-)?[A-Za-z0-9_-]{32,}\b/, 'OpenAI API key'],
  [/\bAIza[0-9A-Za-z_-]{35,}\b/, 'Google API key'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'AWS access key'],
  [/postgres(?:ql)?:\/\/[^:\s"'/]+:[^@\s"']+@(?!localhost|127\.0\.0\.1)[^\s"']*\.(?:neon\.tech|supabase\.co|amazonaws\.com|render\.com)/i, 'hosted database URL with password'],
];
const secretVariables = /^\s*(JWT_SECRET|NEXTAUTH_SECRET|INTERNAL_SERVICE_SECRET|INTERNAL_SERVICE_TOKEN|ML_ARTIFACT_SIGNING_KEY|GROQ_API_KEY|OPENAI_API_KEY)\s*=\s*"?([^"\n]*)"?/gm;
const placeholderValue = /^$|generate|replace|change[-_ ]?me|your[-_ ]|placeholder|example|here/i;
for (const file of await repoFiles(repoRoot)) {
  const content = await readFile(file, 'utf8');
  const relative = path.relative(repoRoot, file);
  if (relative === path.join('scripts', 'security-gate.mjs')) continue;
  for (const [pattern, label] of secretPatterns) {
    if (pattern.test(content)) violations.push(`${relative}: committed secret (${label})`);
  }
  if (path.basename(file) === '.env.example') {
    for (const [, name, value] of content.matchAll(secretVariables)) {
      if (!placeholderValue.test(value)) violations.push(`${relative}: ${name} holds a real-looking value; use a placeholder`);
    }
  }
}

if (violations.length) {
  console.error(violations.join('\n'));
  process.exit(1);
}
console.log('Security gate passed: render sinks, dynamic URLs and committed secrets.');
