# Static Behavior Inventory

This inventory records the targeted static behavior points named in the
Static to Dynamic transformation plan. Items marked resolved now have dynamic
database-backed or security implementations. Items requiring further data
integration are explicitly deferred.

## Syllabus ingestion

| Point | File | Findings | Status |
|---|---|---|---|
| Upload parser entry | `src/app/api/student/syllabus/upload/route.ts` | Upload route owns parsing and persisted syllabus operations. | Defer: move tree to `SyllabusVersion`/`SyllabusNode` projection |
| Student syllabus route | `src/app/api/student/syllabus/[syllabusId]/route.ts` | Legacy route serves a student-owned parsed syllabus. | Deferred: dynamic route added at `/api/student/twin/syllabus` |
| Parser implementation | `ml/syllabus_parser.py` | Heuristic/LangGraph PDF parsing remains the source parser. | Reviewed; partial persistence must be enforced by caller |
| ML parsing response | `ml/server.py` | Prediction and syllabus response paths share the service. | Reviewed |
| Persistence validation | `src/lib/validation/internal-persistence.ts` | Internal LangGraph persistence payload is schema validated. | Resolved for existing internal payload |

## Graph and visualization

| Point | Findings | Status |
|---|---|---|
| Graph components | Existing UI components may contain presentational or static visual placeholders. | `/api/student/twin/graph` now derives active nodes and edges from Prisma rows |
| Student graph route | No legacy route found. | Added |
| Orphaned nodes | No lifecycle existed in legacy schema. | Added `SyllabusNodeLifecycle`; active view excludes orphaned nodes |

## Mastery logic

| Point | File | Findings | Status |
|---|---|---|---|
| AI learning plan | `src/lib/agents/llm-learning-plan.ts` | AI can create study-plan text but must not compute mastery. | Guard: mastery formula remains deterministic |
| Student what-if | `src/app/api/student/what-if/route.ts` | Legacy what-if behavior is isolated to the student route. | Deferred until dynamic state is populated |
| Faculty what-if | `src/app/api/faculty/student/[id]/what-if/route.ts` | Faculty route requires existing access checks. | Deferred |
| Mastery formula | `src/lib/learning/mastery.ts` | Recency, correctness, evidence confidence, difficulty information, and attempt saturation are implemented. | Resolved algorithm foundation |

## Quiz and evaluation

| Point | Findings | Status |
|---|---|---|
| Groq generation | `src/lib/quiz/groq-generator.ts` | AI provider output is fallback-cached/tracked in existing orchestration. | Deferred: persist generated questions through concept map |
| Quiz generation route | `src/app/api/student/quiz-generation/route.ts` | Student route is authenticated. | Deferred: add concept/difficulty tags |
| Quiz attempt route | `src/app/api/student/quizzes/[quizId]/attempts/route.ts` | Attempts can emit assessment evidence. | Deferred: emit `ANSWER_EVAL`/`QUIZ_ATTEMPT` events |

## Twin access and orchestration

| Point | Findings | Status |
|---|---|---|
| Twin access | `src/lib/twin/access.ts` is reused. | Resolved |
| Agent run | `src/app/api/agents/run/route.ts` remains protected and logged. | Reviewed |
| Agent logs | `src/app/api/agents/logs/[studentId]/route.ts` is student/faculty scoped. | Reviewed |
| Event recovery | `/api/internal/events/drain` and `drainLearningEvents` projection exist. | Resolved foundation |

## Security sinks

| Sink | Findings | Status |
|---|---|---|
| `dangerouslySetInnerHTML` | One root-layout CSRF bootstrap script is hardcoded and contains no DB/AI input. | Explicit sanitized allowlist exception; CI gate permits only the layout file |
| `href` database values | Submission links are the only known database-derived external links. | Write-time and render-time `safeExternalUrl` applied |
| `src` database values | No confirmed database-derived image or media source found in current scan. | Explicit review required for future resource rows |
| HTML/markdown | No current AI tutor markdown renderer is confirmed. | `escapeHtml` is available; AI markdown requires a full markdown sanitizer before React HTML rendering |
