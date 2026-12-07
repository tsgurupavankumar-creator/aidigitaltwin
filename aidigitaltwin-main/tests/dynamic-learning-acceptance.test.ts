import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateMastery } from '../src/lib/learning/mastery';
import { buildStudentGraph, chooseRecommendation, type RecommendationNode } from '../src/lib/learning/recommendations';
import { chooseDiagnostic } from '../src/lib/learning/diagnostics';
import { planSyllabusVersionMigration } from '../src/lib/learning/syllabus-version';
import { learningEventAffectsMastery, learningEventIdempotencyKey, topicOpenedState } from '../src/lib/learning/events';
import { eventRetryDelayMs, shouldDeadLetter } from '../src/lib/learning/event-retry';
import { canFacultyViewTwin } from '../src/lib/learning/faculty-access';
import { presentLearningResources } from '../src/lib/learning/resources';
import { safeExternalUrl } from '../src/lib/security/safe-url';
import { escapeHtml } from '../src/lib/security/sanitize-html';

const now = new Date('2026-12-06T00:00:00Z');

test('01 new student has no fabricated graph mastery and all concepts are not assessed', () => {
  const graph = buildStudentGraph([
    { id: 'n1', title: 'Topic 1', kind: 'TOPIC', lifecycle: 'ACTIVE', orderIndex: 0 },
    { id: 'n2', title: 'Topic 2', kind: 'TOPIC', lifecycle: 'ACTIVE', orderIndex: 1 },
  ], [], []);
  assert.deepEqual(graph.nodes.map((node) => [node.status, node.mastery]), [
    ['NOT_ASSESSED', null], ['NOT_ASSESSED', null],
  ]);
});

test('02 syllabus stable keys map unchanged nodes across versions', () => {
  const migration = planSyllabusVersionMigration(
    [{ id: 'v1-topic', stableKey: 'same-path' }],
    [{ id: 'v2-topic', stableKey: 'same-path' }],
  );
  assert.deepEqual(migration.matched, [{ previousId: 'v1-topic', nextId: 'v2-topic', stableKey: 'same-path' }]);
});

test('03 opening a topic starts activity but does not grant mastery', () => {
  assert.equal(topicOpenedState(null), 'IN_PROGRESS');
  assert.equal(topicOpenedState({ evidenceCount: 0, status: 'NOT_ASSESSED' }), 'IN_PROGRESS');
  assert.equal(topicOpenedState({ evidenceCount: 2, status: 'DEVELOPING' }), 'DEVELOPING');
});

test('04 a failed quiz yields a low mastery assessment state', () => {
  const result = calculateMastery([{ correct: false, occurredAt: now, difficulty: 3 }], 30, 0.25, now);
  assert.equal(result.mastery, 0);
  assert.equal(result.status, 'NEEDS_IMPROVEMENT');
});

test('05 improvement after remediation increases mastery and confidence', () => {
  const before = calculateMastery([{ correct: false, occurredAt: '2026-12-04T00:00:00Z', difficulty: 3 }], 30, 0.25, now);
  const after = calculateMastery([
    { correct: false, occurredAt: '2026-12-04T00:00:00Z', difficulty: 3 },
    { correct: true, occurredAt: '2026-12-06T00:00:00Z', difficulty: 3 },
  ], 30, 0.25, now);
  assert.ok(after.mastery > before.mastery);
  assert.ok(after.confidence > before.confidence);
});

test('06 recent failures can regress earlier mastered evidence', () => {
  const attempts = [
    ...Array.from({ length: 4 }, (_, index) => ({ correct: true, occurredAt: `2026-08-0${index + 1}T00:00:00Z`, difficulty: 3 })),
    ...Array.from({ length: 4 }, (_, index) => ({ correct: false, occurredAt: `2026-12-0${index + 1}T00:00:00Z`, difficulty: 3 })),
  ];
  const result = calculateMastery(attempts, 30, 0.25, now);
  assert.ok(result.mastery < 80);
  assert.notEqual(result.status, 'MASTERED');
});

test('07 HEADLINE: two students on the same DBMS syllabus get different graph JSON and recommendations', () => {
  const syllabus = [
    { id: 'fd', title: 'Functional Dependencies', kind: 'TOPIC', lifecycle: 'ACTIVE' as const, orderIndex: 0 },
    { id: 'norm', title: 'Normalization', kind: 'TOPIC', lifecycle: 'ACTIVE' as const, orderIndex: 1 },
  ];
  const edges = [{ sourceNodeId: 'fd', targetNodeId: 'norm', type: 'REQUIRED', strength: 1 }];
  const aStates = [
    { nodeId: 'fd', mastery: 25, confidence: 0.8, status: 'NEEDS_IMPROVEMENT', evidenceCount: 6, lastActivityAt: now },
    { nodeId: 'norm', mastery: 90, confidence: 0.9, status: 'MASTERED', evidenceCount: 8, lastActivityAt: now },
  ];
  const bStates = [
    { nodeId: 'fd', mastery: 95, confidence: 0.9, status: 'MASTERED', evidenceCount: 8, lastActivityAt: now },
    { nodeId: 'norm', mastery: 30, confidence: 0.8, status: 'NEEDS_IMPROVEMENT', evidenceCount: 6, lastActivityAt: now },
  ];
  const graphA = buildStudentGraph(syllabus, aStates, edges);
  const graphB = buildStudentGraph(syllabus, bStates, edges);
  assert.notDeepEqual(graphA, graphB);
  const recommendationNodes = (states: typeof aStates): RecommendationNode[] => syllabus.map((node) => {
    const state = states.find((item) => item.nodeId === node.id)!;
    return { ...node, mastery: state.mastery, confidence: state.confidence, status: state.status };
  });
  const recommendationA = chooseRecommendation(recommendationNodes(aStates), edges);
  const recommendationB = chooseRecommendation(recommendationNodes(bStates), edges);
  assert.equal(recommendationA?.targetNodeId, 'fd');
  assert.equal(recommendationB?.targetNodeId, 'norm');
  assert.notEqual(recommendationA?.targetNodeId, recommendationB?.targetNodeId);
});

test('08 syllabus migration preserves matching rows and marks removed nodes orphaned', () => {
  const migration = planSyllabusVersionMigration(
    [{ id: 'same-v1', stableKey: 'same' }, { id: 'removed-v1', stableKey: 'removed' }],
    [{ id: 'same-v2', stableKey: 'same' }],
  );
  assert.equal(migration.matched[0].previousId, 'same-v1');
  assert.deepEqual(migration.previousLifecycle, [
    { id: 'same-v1', lifecycle: 'SUPERSEDED' },
    { id: 'removed-v1', lifecycle: 'ORPHANED' },
  ]);
});

test('09 faculty twin access rejects a student outside faculty-owned enrollment', () => {
  assert.equal(canFacultyViewTwin(false), false);
  assert.equal(canFacultyViewTwin(true), true);
});

test('10 a weak prerequisite drives recommendation to the prerequisite concept', () => {
  const nodes: RecommendationNode[] = [
    { id: 'fd', title: 'Functional Dependencies', orderIndex: 0, lifecycle: 'ACTIVE', mastery: 20, confidence: 0.8, status: 'NEEDS_IMPROVEMENT' },
    { id: 'norm', title: 'Normalization', orderIndex: 1, lifecycle: 'ACTIVE', mastery: 90, confidence: 0.9, status: 'MASTERED' },
  ];
  assert.equal(chooseRecommendation(nodes, [{ sourceNodeId: 'fd', targetNodeId: 'norm', type: 'REQUIRED' }])?.targetNodeId, 'fd');
});

test('11 event idempotency key is deterministic for the same source and node', () => {
  assert.equal(learningEventIdempotencyKey('quiz-attempt', 'attempt-1', 'node-1'), learningEventIdempotencyKey('quiz-attempt', 'attempt-1', 'node-1'));
  assert.notEqual(learningEventIdempotencyKey('quiz-attempt', 'attempt-1', 'node-1'), learningEventIdempotencyKey('quiz-attempt', 'attempt-2', 'node-1'));
});

test('12 cold-start diagnostic selects course topics and leaves untouched concepts unassessed', () => {
  const result = chooseDiagnostic(false, [
    { id: 'unit', kind: 'UNIT', confidence: null, lastActivityAt: null, evidenceCount: 0 },
    { id: 'topic-1', kind: 'TOPIC', confidence: null, lastActivityAt: null, evidenceCount: 0 },
    { id: 'topic-2', kind: 'TOPIC', confidence: null, lastActivityAt: null, evidenceCount: 0 },
  ], now);
  assert.equal(result.kind, 'COLD_START');
  assert.deepEqual(result.nodeIds, ['topic-1', 'topic-2']);
});

test('13 stale refresh targets only stale or decayed evidence nodes', () => {
  const result = chooseDiagnostic(true, [
    { id: 'fresh', kind: 'TOPIC', confidence: 0.8, lastActivityAt: now, evidenceCount: 4 },
    { id: 'stale', kind: 'TOPIC', confidence: 0.8, lastActivityAt: new Date('2026-10-01T00:00:00Z'), evidenceCount: 4 },
    { id: 'untouched', kind: 'TOPIC', confidence: 0, lastActivityAt: null, evidenceCount: 0 },
  ], now, 30);
  assert.equal(result.kind, 'STALE_REFRESH');
  assert.deepEqual(result.nodeIds, ['stale']);
});

test('14 hard correct evidence raises confidence but does not inflate mastery or bypass breadth', () => {
  const easy = calculateMastery([{ correct: true, occurredAt: now, difficulty: 1 }], 30, 0.25, now);
  const hard = calculateMastery([{ correct: true, occurredAt: now, difficulty: 5 }], 30, 0.25, now);
  assert.equal(hard.mastery, easy.mastery);
  assert.ok(hard.confidence > easy.confidence);
  assert.notEqual(hard.status, 'MASTERED');
});

test('15 mastery weights recent evidence above old evidence', () => {
  const result = calculateMastery([
    { correct: true, occurredAt: '2026-01-01T00:00:00Z', difficulty: 3 },
    { correct: false, occurredAt: now, difficulty: 3 },
  ], 30, 0.25, now);
  assert.ok(result.mastery < 50);
});

test('16 attempt saturation caps same-day evidence and prevents mastery inflation', () => {
  const one = calculateMastery([{ correct: true, occurredAt: now, difficulty: 3 }], 30, 0.25, now);
  const repeated = calculateMastery(Array.from({ length: 20 }, () => ({ correct: true, occurredAt: now, difficulty: 3 })), 30, 0.25, now);
  assert.equal(repeated.effectiveEvidence, 1);
  assert.equal(repeated.mastery, one.mastery);
  assert.notEqual(repeated.status, 'MASTERED');
});

test('17 prerequisite isolation targets the weak prerequisite, not its mastered chapter', () => {
  const nodes: RecommendationNode[] = [
    { id: 'fd', title: 'Functional Dependencies', orderIndex: 0, lifecycle: 'ACTIVE', mastery: 20, confidence: 0.8, status: 'NEEDS_IMPROVEMENT' },
    { id: 'chapter', title: 'Normalization chapter', orderIndex: 1, lifecycle: 'ACTIVE', mastery: 95, confidence: 0.9, status: 'MASTERED' },
  ];
  const result = chooseRecommendation(nodes, [{ sourceNodeId: 'fd', targetNodeId: 'chapter', type: 'REQUIRED' }]);
  assert.equal(result?.targetNodeId, 'fd');
  assert.notEqual(result?.targetNodeId, 'chapter');
});

test('18 every recommendation has a reason and non-empty evidence-based explanation', () => {
  const result = chooseRecommendation([
    { id: 'topic', title: 'Candidate Keys', orderIndex: 0, lifecycle: 'ACTIVE', mastery: null, confidence: null, status: 'NOT_ASSESSED' },
  ], []);
  assert.ok(result?.reasonCode);
  assert.match(result?.explanation ?? '', /Candidate Keys/);
});

test('19 concept detail resource presentation sanitizes URLs and has an explicit empty state', () => {
  const available = presentLearningResources([
    { title: 'Notes', url: 'https://example.com/notes' },
    { title: 'Unsafe', url: 'javascript:alert(1)' },
  ]);
  assert.equal(available.resourceState, 'available');
  assert.equal(available.resources[1].url, null);
  assert.equal(presentLearningResources([]).resourceState, 'empty');
});

test('20 event retry backoff is bounded and replay exhaustion dead-letters', () => {
  assert.equal(eventRetryDelayMs(1), 30_000);
  assert.equal(eventRetryDelayMs(2), 60_000);
  assert.equal(eventRetryDelayMs(20), 3_600_000);
  assert.equal(shouldDeadLetter(5, 5), true);
  assert.equal(shouldDeadLetter(4, 5), false);
});

test('21 AI tutor questions do not affect mastery', () => {
  assert.equal(learningEventAffectsMastery('AI_TUTOR_QUESTION'), false);
  assert.equal(learningEventAffectsMastery('QUIZ_ATTEMPT'), true);
});

test('22 URL validation and HTML escaping use separate output-safe helpers', () => {
  assert.equal(safeExternalUrl('javascript:alert(1)'), null);
  assert.equal(safeExternalUrl('data:text/html,<script>alert(1)</script>'), null);
  assert.equal(safeExternalUrl('https://user:pass@example.com'), null);
  assert.equal(safeExternalUrl('ftp://example.com'), null);
  assert.equal(safeExternalUrl(`https://example.com/${'x'.repeat(2001)}`), null);
  assert.equal(safeExternalUrl('user' + ':' + 'pass@' + 'example.com'), null);
  assert.equal(escapeHtml('<script>alert(1)</script>'), '&lt;script&gt;alert(1)&lt;/script&gt;');
  assert.equal(escapeHtml('" onmouseover="alert(1)'), '&quot; onmouseover=&quot;alert(1)');
});

// Track A scenario 22: the actual Track B React component, not just an escape helper.
test('22A MessageBubble renders untrusted script as escaped text', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { MessageBubble } = await import('../src/components/tutor/MessageBubble');
  const html = renderToStaticMarkup(React.createElement(MessageBubble, { role: 'assistant', content: '<script>alert(1)</script>' }));
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'), 'Literal tag should be encoded');
  assert.ok(!html.includes('<script>'), 'No executable script element may be rendered');
});

test('22B MessageBubble: every injection payload is inert text, for both roles, including inside **bold** and `code`', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { MessageBubble } = await import('../src/components/tutor/MessageBubble');
  const payloads = [
    '<script>alert(1)</script>',
    '<img src=x onerror=alert(1)>',
    '" onmouseover="alert(1)',
    '<a href="javascript:alert(1)">click</a>',
    '[click me](javascript:alert(1))',
    '<iframe srcdoc="<script>alert(1)</script>"></iframe>',
    '<svg onload=alert(1)>',
    '**<script>alert(2)</script>**',
    '`<img src=x onerror=alert(3)>`',
    '- <script>alert(4)</script>',
  ];
  for (const role of ['assistant', 'user'] as const) {
    for (const content of payloads) {
      const html = renderToStaticMarkup(React.createElement(MessageBubble, { role, content }));
      // Escaped text contains no raw '<', so every <...> in the output is a real element the component made.
      const tags = html.match(/<[^>]+>/g) ?? [];
      const names = new Set(tags.map((t) => t.replace(/^<\/?/, '').split(/[\s>/]/)[0].toLowerCase()));
      for (const name of names) assert.ok(['div', 'p', 'span', 'strong', 'code'].includes(name), `${role}: only the component's own elements, got <${name}> for ${content}`);
      for (const t of tags) {
        const attrs = [...t.matchAll(/\s([a-zA-Z-]+)=/g)].map((m) => m[1].toLowerCase());
        for (const a of attrs) assert.ok(['class', 'data-role', 'aria-hidden'].includes(a), `${role}: unexpected attribute ${a} for ${content}`);
      }
      assert.ok(html.includes('&lt;') || !content.includes('<'), `${role}: angle brackets are escaped for ${content}`);
    }
  }
  const bold = renderToStaticMarkup(React.createElement(MessageBubble, { role: 'assistant', content: '**<script>alert(2)</script>**' }));
  assert.ok(bold.includes('<strong class="font-semibold">&lt;script&gt;alert(2)&lt;/script&gt;</strong>'), 'payload inside bold stays text');
});

test('22C MessageBubble: legitimate tutor formatting still renders (bold, code, bullets, line breaks, long text)', async () => {
  const React = await import('react');
  const { renderToStaticMarkup } = await import('react-dom/server');
  const { MessageBubble } = await import('../src/components/tutor/MessageBubble');
  const reply = [
    'A **primary key** uniquely identifies a row.',
    'Use `SELECT * FROM students WHERE id = 1;` to fetch one.',
    '- It cannot be NULL',
    '* It must be unique',
    '',
    `Remember: a < b && c > d is fine to write. ${'long '.repeat(400)}end`,
  ].join('\n');
  const html = renderToStaticMarkup(React.createElement(MessageBubble, { role: 'assistant', content: reply }));
  assert.ok(html.includes('<strong class="font-semibold">primary key</strong>'));
  assert.ok(html.includes('SELECT * FROM students WHERE id = 1;</code>'));
  assert.equal((html.match(/<span aria-hidden="true" class="select-none">•<\/span>/g) ?? []).length, 2, 'two bullet items');
  assert.ok(html.includes('a &lt; b &amp;&amp; c &gt; d'), 'comparison operators shown literally');
  assert.ok(html.includes(' end</p>'), 'long text rendered in full');
  assert.ok(html.includes('data-role="assistant"') && html.includes('AI Tutor'));
  const user = renderToStaticMarkup(React.createElement(MessageBubble, { role: 'user', content: 'Why is 3NF needed?' }));
  assert.ok(user.includes('data-role="user"') && user.includes('You') && user.includes('Why is 3NF needed?'));
});
