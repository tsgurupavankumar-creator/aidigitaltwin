import test from 'node:test';
import assert from 'node:assert/strict';
import { safeExternalUrl } from '../src/lib/security/safe-url';
import { escapeHtml } from '../src/lib/security/sanitize-html';

test('safeExternalUrl accepts http and https links', () => {
  assert.equal(safeExternalUrl('https://example.com/work'), 'https://example.com/work');
  assert.equal(safeExternalUrl('http://example.com/work'), 'http://example.com/work');
});

test('safeExternalUrl rejects executable and credential URLs', () => {
  assert.equal(safeExternalUrl('javascript:alert(1)'), null);
  assert.equal(safeExternalUrl('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(safeExternalUrl('https://user:pass@example.com/work'), null);
  assert.equal(safeExternalUrl('ftp://example.com/work'), null);
  assert.equal(safeExternalUrl(`https://example.com/${'x'.repeat(2001)}`), null);
  assert.equal(safeExternalUrl('<script>alert(1)</script>'), null);
});

test('escapeHtml encodes script and attribute injection payloads', () => {
  assert.equal(escapeHtml('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
  assert.equal(escapeHtml('" onmouseover="alert(1)'), '&quot; onmouseover=&quot;alert(1)');
});
