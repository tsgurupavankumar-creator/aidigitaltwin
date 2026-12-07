# Track A — Backend proof & test-hardening handoff

**Status (2026-12-07): A1–A8 done.** Every item below ran against a real, disposable PostgreSQL 16
database (`127.0.0.1:55432/academic_twin_acceptance`); nothing ran against Neon or any shared database.
Raw logs are in `docs/verification/`.

> **Engine note.** In the environment used for this work the native Prisma engine download
> (`binaries.prisma.sh`) was blocked, so Prisma ran through its official WASM schema engine and the
> `@prisma/adapter-pg` driver adapter. That harness lived outside the repository and is **not** shipped. The
> SQL, migrations, schema and application code are the same either way, but run the commands in
> "Re-run on your machine" once with the normal engine before submission.

## V3 native-engine verification record

- **WASM verification:** VERIFIED from the previous audit only; no native engine claim is added here.
- **Native engine verification:** REQUIRES MANUAL VERIFICATION on macOS or a machine that can download Prisma engines.
- **Reason:** this Windows environment has no Docker executable and could not execute a real PostgreSQL/Prisma native integration in the V3 pass.

Run on macOS:
```bash
docker run -d --name twin-test -p 55432:5432 -e POSTGRES_HOST_AUTH_METHOD=trust -e POSTGRES_DB=academic_twin_acceptance postgres:16
export DATABASE_URL='postgresql://postgres@127.0.0.1:55432/academic_twin_acceptance?schema=public'
export REAL_DB_TESTS=1
npm ci
npx prisma generate
npx prisma migrate deploy
npx prisma validate
npm run test:real-db:verify
```

## Results

| Item | Exact test name (file) | Result | What it proves |
|---|---|---|---|
| A1 index rename | `prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma --exit-code` | **PASS** (exit 0) | New migration `20261207120000_rename_legacy_prerequisite_index` renames the 63-char-truncated legacy index to the name Prisma expects. Fresh `migrate deploy` applies all 8 migrations. `verification/1-migrate-deploy.txt`, `2-migrate-diff.txt`, `a1-migrate-diff.txt` |
| A2 dead-letter | `20 REAL DB: five failed drains dead-letter event, create exactly one Alert, sixth is no-op` (`tests/event-drain-db.test.ts`) | **PASS** | Backoff, `replayCount` 1→5, dead-letter at `EVENT_MAX_REPLAY`, one SYSTEM/CRITICAL Alert, 6th drain changes nothing |
| A2 race | `20b REAL DB: concurrent drainers (inline + internal endpoint) on the last retry count once and raise ONE Alert` | **PASS** | **Bug found and fixed:** the internal drain endpoint had its own drain loop and raised 2 Alerts for one event in 2 of 3 runs; it now uses the shared conditional drain (10/10 runs: 1 Alert). `verification/a2-race.txt` |
| A2 auth | `20c REAL DB: the internal drain endpoint refuses requests without the service token` | **PASS** | 401 without `x-internal-service-token` |
| A3 versioning | `08 REAL DB: v2 preserves matched student mastery and ORPHANs removed nodes without deletion` (`tests/syllabus-version.test.ts`) | **PASS** | Matched concepts keep mastery/confidence/evidence; removed ones become ORPHANED; no rows deleted |
| A3 via upload | `08-U REAL DB: uploading v1 then v2 through POST /api/student/syllabus/upload preserves mastery and ORPHANs removed concepts` | **PASS** | Same through the real upload route (parser replaced by a local HTTP stand-in returning a fixed tree) |
| A3 bugs | (both tests above) | **2 bugs fixed** | (1) evidence after a new version only counted the new node's events → evidence reset 3→1; now follows the concept lineage (`stableKey`). (2) `"  KEYS "` vs `"Keys"` gave different stable keys → concept orphaned, mastery lost; titles are canonicalised. Faculty resources now move to the retained concept. `verification/a3-bugs.txt` |
| A4 persistence | `19 REAL DB: faculty resource persistence, student concept association, safe URL, empty state` (`tests/learning-resource.test.ts`) | **PASS** | Through the real faculty and student route handlers with real sessions: CRUD, revisions, `javascript:` rejected, empty state, other faculty gets 404 |
| A4 HTTP | `19 HTTP: faculty POST persists a learning resource, student concept detail shows it, unsafe URL rejected, CSRF enforced` (`tests/learning-resource-http.test.ts`) | **PASS** | Over real HTTP against `next start`: signs in through `/api/auth/login/*`, uses the CSRF cookie + header, 403 without CSRF, 201 create, student sees it, 400 for `javascript:`, student write refused. `verification/a4-http.txt` |
| A5 cold start | `12 REAL DB: COLD_START — a new student starts and submits; answered concepts get evidence, untouched stay NOT_ASSESSED` (`tests/diagnostic-flow.test.ts`) | **PASS** | Real `/api/student/diagnostic/start` + `/submit`; single-use; no invented mastery; targets returned with concept names |
| A5 stale | `13 REAL DB: STALE_REFRESH — only stale concepts are re-asked, and answers update only those` | **PASS** | Fresh concepts are not re-asked or changed |
| A5 bug | `13b REAL DB: an older event projected late does not move lastActivityAt backwards (no false staleness)` | **PASS, bug fixed** | `lastActivityAt` used to move backwards when an older event was projected late |
| A6 XSS | `22A`, `22B`, `22C` (`tests/dynamic-learning-acceptance.test.ts`) | **PASS** | Renders the real `MessageBubble`: script/img/svg/attribute payloads stay text for both roles, also inside `**bold**`/`` `code` ``; legitimate formatting still renders. Browser check: `docs/screenshots/07-tutor-xss-safe.png` (0 script elements, 0 dialogs) |
| A7 inline drain | `A7 REAL DB: …` ×4 (`tests/event-drain-db.test.ts`) | **PASS** | `GET /api/student/twin/syllabus` drains at most 1 event (the caller's own first), never projects an event twice under concurrency, and a failing event never breaks the read |
| Security gate | `npm run security:gate` | **PASS** | Now also scans tracked files for committed secrets (see below) |

Full run: **288 tests, 288 passed, 0 failed, 0 skipped** (`npm test`), `npx tsc --noEmit` 0 errors,
`npm run build` succeeded, ML `python -m unittest discover -s tests` 43 passed.
Mutation checks: each bug fix above was reverted once and its test failed, then restored.

## Other backend fixes made during this pass

- **Duplicate session tokens:** two sign-ins by the same user in the same second produced the same JWT
  and the second login failed on the unique session key. Tokens now carry a random `jti`.
  Test: `every token is unique: two sign-ins by the same user in the same second get different tokens`.
- **Recommendation reason codes:** every recommendation was stored as `AI_FALLBACK`. The real reason
  (`PREREQUISITE_GAP`, `LOW_MASTERY`, `NEXT_UNSTARTED`, `REVISION`) is kept; `source` says whether the rules
  or the LangGraph workflow wrote the text; unchanged evidence reuses the last log row; the learning path
  is returned with concept titles. Tests `18`, `18b`.
- **Quiz → concept filter:** `?concept=<nodeId>` returned no quizzes; it now resolves the concept's lineage.
- **Quiz before/after:** attempts snapshot concept states before and after projection and store them
  (AgentLog `QUIZ` / `quiz_attempt_progress`); `/result` returns them. Test `B5 REAL DB: …` (`tests/quiz-progress.test.ts`).
- **Resource requests:** `POST /api/student/twin/concepts/[nodeId]/resources` records a `RESOURCE_REQUEST`
  event (idempotent per student/concept/day). Faculty see open requests.
- **Committed secrets:** `.env.example` contained a real-looking Groq API key, internal service secret and
  signing key. Replaced with placeholders; `security:gate` now fails on Groq/OpenAI keys, hosted DB URLs
  with passwords, and non-placeholder secrets in `.env.example`. **Rotate that Groq key in the Groq console**:
  it was in earlier ZIPs.

## API contracts (new or changed)

| Method / path | Auth | Contract |
|---|---|---|
| GET `/api/student/twin/syllabus?courseId=` | student, enrolled | `200 {courseId, version, nodes[]}`; drains ≤ 1 pending event first |
| GET `/api/student/twin/graph?courseId=` | student, enrolled | `200 {nodes, edges, changedNodeIds, lastEventAt, …}` |
| GET `/api/student/twin/concepts/[nodeId]` | student, enrolled | `200 {node, state, resources, resourceState: 'available'│'empty'}` |
| POST `/api/student/twin/concepts/[nodeId]/resources` | student, enrolled, CSRF | `202 {requested, alreadyRequested, message}`; `404` if not enrolled or concept not ACTIVE |
| GET `/api/student/twin/recommendation?courseId=` | student, enrolled | `200 {recommendation:{targetNodeId, reasonCode, source, prerequisiteChain, prerequisiteChainTitles, explanation, insufficientEvidence}}` |
| POST `/api/student/diagnostic/start` | student, CSRF | `{courseId}` → `200 {assessment, nodeIds, targets:[{id,title}], questions, insufficientEvidence, message}` |
| POST `/api/student/diagnostic/submit` | student, CSRF | `{assessmentId, answers}` → `200 {assessmentId, evaluated, projected, pendingProjection, untouchedConceptsRemainUnassessed}` |
| POST `/api/student/quizzes/[quizId]/attempts` | student, CSRF | `201 {…, conceptStates:[{nodeId, conceptName, before, after, masteryDelta, confidenceDelta, evidenceDelta, statusChanged, pendingProjection}]}` |
| GET `/api/student/quizzes/[quizId]/result?attemptId=` | student | `200 {…, conceptStates, conceptStatesAvailable}`; never invents a "before" |
| GET `/api/student/quizzes?concept=<nodeId>` | student | quizzes whose questions map to that concept's lineage |
| GET `/api/faculty/courses/[courseId]/twin/nodes` | faculty owning course | `200 {version, nodes:[{id, parentId, kind, title, resourceCount, openRequests}]}` |
| POST/PATCH/DELETE `/api/faculty/courses/[courseId]/twin/nodes/[nodeId]/resources[/id]` | faculty owning course, CSRF | `201 {resource}`; `400` for non-http(s) URL; `404` for a course you don't own |
| POST `/api/internal/events/drain` | `x-internal-service-token` | `200 {drained, failed, deadLettered, batchMs}` (batch of 25) |
| POST `/api/student/tutor/messages` | student, CSRF | `200 {reply, source:'groq'}` or `503 AI_UNAVAILABLE`; no fabricated reply |

## Re-run on your machine (macOS bash; Windows PowerShell equivalents in README.md)

```bash
docker run -d --name twin-test -p 55432:5432 -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16
export DATABASE_URL='postgresql://postgres@127.0.0.1:55432/academic_twin_acceptance?schema=public'
export JWT_SECRET='ci-only-secret-value-with-at-least-32-characters'
export INTERNAL_SERVICE_SECRET='ci-only-internal-secret-value-with-at-least-32-characters'
npm ci && npx prisma generate
npm run security:gate
npx prisma migrate deploy
createdb -h 127.0.0.1 -p 55432 -U postgres academic_twin_shadow   # once
npx prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma --exit-code \
  --shadow-database-url 'postgresql://postgres@127.0.0.1:55432/academic_twin_shadow'
npm test
npx tsc --noEmit
npm run build
# A4 over HTTP (second terminal: npm start on the same DB, after seeding)
SEED_CONFIRM_WIPE=yes SEED_STUDENT_PASSWORD='demo-student-pass' SEED_FACULTY_PASSWORD='demo-faculty-pass' npx prisma db seed
TRACK_A_BASE_URL=http://127.0.0.1:3000 TRACK_A_FACULTY_ID=FAC001 TRACK_A_FACULTY_PASSWORD='demo-faculty-pass' \
TRACK_A_STUDENT_ROLL=24BCE2032 TRACK_A_STUDENT_DOB=2005-03-10 TRACK_A_STUDENT_PASSWORD='demo-student-pass' \
npx tsx --test tests/learning-resource-http.test.ts
```

With the native engine, `migrate diff --from-migrations` needs a shadow database (the empty
`academic_twin_shadow` created above). Exit code 0 means migrations and schema match.

## Known limits

- The upload test (`08-U`) uses a local stand-in for the Python parser; the parser itself is covered by
  `ml/tests/test_syllabus_parser.py`.
- The AI tutor needs `GROQ_API_KEY`; without it the route returns 503 and the screen says so.
- Scenario 7 (two students, same syllabus, different twins) is unchanged and passing (`07 HEADLINE: …`).
