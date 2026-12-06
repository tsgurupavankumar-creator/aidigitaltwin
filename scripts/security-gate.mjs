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

if (violations.length) {
  console.error(violations.join('\n'));
  process.exit(1);
}
console.log('Security render sink gate passed.');
