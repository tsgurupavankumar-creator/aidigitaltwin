# AI Academic Digital Twin

Next.js 15 (App Router, TypeScript) + Prisma/PostgreSQL + a Python FastAPI/LangGraph ML service.
Every student has a learning twin per course: a versioned syllabus tree whose concept states
(mastery, confidence, evidence) are projected from recorded learning events.

Requirements: **Node.js 20 or 22**, **PostgreSQL 14+** (16 used in testing), **Python 3.12–3.14**.
On Windows, `start.bat` runs the steps below for you; the manual steps are the same on both systems.

## 1. Configure

| | macOS / Linux | Windows (PowerShell) |
|---|---|---|
| Copy env | `cp .env.example .env` | `Copy-Item .env.example .env` |
| Make a secret | `openssl rand -base64 48` | `node -e "console.log(require('crypto').randomBytes(48).toString('base64'))"` |

Fill in `.env`: `DATABASE_URL`, `JWT_SECRET` and `INTERNAL_SERVICE_SECRET` (≥ 32 characters each,
placeholders are refused at start-up), and `GROQ_API_KEY` if you want AI quiz generation.
`.env` is git-ignored; **never commit it**. `npm run security:gate` fails if a real key appears in any
tracked file, including `.env.example`.

### Quiz generation mode

| `QUIZ_GENERATION_MODE` | What `/api/student/quiz-generation` does |
|---|---|
| unset / anything except `stub` | Real Groq generation (needs `GROQ_API_KEY`). Output is schema-validated; failure returns 503 (or 429 when rate-limited). It never silently falls back to template questions. Limited to 8 generations per student per hour. |
| `stub` | Deterministic template questions built from the selected syllabus topics, no AI call. For offline demos and tests only. |

## 2. Install, migrate, run

Same commands on macOS/Linux (bash/zsh) and Windows (PowerShell):

```bash
npm ci
npx prisma generate
npx prisma migrate deploy
npm run dev            # http://localhost:3000
```

ML service (second terminal):

```bash
cd ml
python -m venv .venv          # Windows may need: py -m venv .venv
# macOS/Linux:        source .venv/bin/activate
# Windows PowerShell: .\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
python -m uvicorn server:app --host 127.0.0.1 --port 8000
```

See `ml/README.md` for training and `ml/ARTIFACT_SECURITY.md` for signing model files.

## 3. Demo data (reproducible)

The seed **erases** students, courses, attendance, grades, syllabus versions and agent data, then
recreates a demo world. It refuses to run unless the database is local (or you name the remote host
explicitly with `SEED_TARGET_HOST`) **and** `SEED_CONFIRM_WIPE=yes`. Never run it on the team's shared
database.

```bash
# macOS/Linux
SEED_CONFIRM_WIPE=yes SEED_STUDENT_PASSWORD='choose-a-demo-password' SEED_FACULTY_PASSWORD='choose-another' npx prisma db seed
```
```powershell
# Windows PowerShell
$env:SEED_CONFIRM_WIPE="yes"; $env:SEED_STUDENT_PASSWORD="choose-a-demo-password"; $env:SEED_FACULTY_PASSWORD="choose-another"; npx prisma db seed
```

What it creates (all through the real services, not hand-written rows):

- Faculty `FAC001` (owns CS301 Database Systems) and `FAC002`; students `24BCE0480` (DOB 2005-06-15),
  `24BCE2038` (2005-08-22), `24BCE2032` (2005-03-10). Passwords are the ones you passed in.
- For CS301 and CS302: a syllabus, its versioned concept tree (`persistSyllabusVersion`), prerequisite
  edges, faculty learning resources, and per-student answer histories recorded as `LearningEvent`s and
  projected by `projectLearningEvent`. Students therefore start with **different** twins.
- Each run is identical apart from timestamps.

## 4. Using the twin

Student: **Dashboard → course → Syllabus** (tree, "Gaps only" filter) → a concept → *Start learning*,
*Take quiz* (quizzes covering that concept), *Ask AI tutor*, or *Request resources* when the faculty has
added none. After a quiz, the result page shows the real before/after reading for each concept and the
twin graph highlights the concepts that changed.

Faculty: **Faculty → course → Learning resources** lists every concept with its resource count and open
student requests; add, edit or remove notes, examples, videos and links there. Only `http(s)` URLs are
accepted.

## 5. Validation

```bash
npm run security:gate      # render sinks, unsafe dynamic URLs, committed secrets
npm test                   # unit + real-database tests (see below)
npx tsc --noEmit
npm run build
cd ml && python -m unittest discover -s tests -v
```

### Real-database tests

Tests that touch PostgreSQL run only against a disposable database at exactly
`localhost:55432/academic_twin_acceptance`; with any other `DATABASE_URL` they are reported as **skipped**
with the reason (never silently passed). To run them:

```bash
# start a throw-away PostgreSQL on port 55432 (Docker shown; any local install works)
docker run -d --name twin-test -p 55432:5432 -e POSTGRES_HOST_AUTH_METHOD=trust postgres:16
# macOS/Linux
export DATABASE_URL='postgresql://postgres@127.0.0.1:55432/academic_twin_acceptance?schema=public'
export JWT_SECRET='ci-only-secret-value-with-at-least-32-characters'
export INTERNAL_SERVICE_SECRET='ci-only-internal-secret-value-with-at-least-32-characters'
npx prisma migrate deploy && npm test
```
```powershell
# Windows PowerShell
$env:DATABASE_URL="postgresql://postgres@127.0.0.1:55432/academic_twin_acceptance?schema=public"
$env:JWT_SECRET="ci-only-secret-value-with-at-least-32-characters"
$env:INTERNAL_SERVICE_SECRET="ci-only-internal-secret-value-with-at-least-32-characters"
npx prisma migrate deploy; npm test
```

`tests/learning-resource-http.test.ts` additionally needs a running server (`npm run build && npm start`)
on the seeded test database and `TRACK_A_BASE_URL`, `TRACK_A_FACULTY_ID`, `TRACK_A_FACULTY_PASSWORD`,
`TRACK_A_STUDENT_ROLL`, `TRACK_A_STUDENT_DOB`, `TRACK_A_STUDENT_PASSWORD`; without them it is skipped.

## 6. Calling the API from a terminal

Every non-GET `/api/*` call needs the session cookie **and** the CSRF token (cookie + `x-csrf-token` header).

```bash
curl -c cookies.txt http://localhost:3000/api/auth/csrf
curl -b cookies.txt -c cookies.txt -H "Content-Type: application/json" \
  -d '{"facultyId":"FAC001","password":"<password>"}' http://localhost:3000/api/auth/login/faculty
TOKEN=$(awk '$6=="csrf_token"{print $7}' cookies.txt)
curl -b cookies.txt -H "x-csrf-token: $TOKEN" -H "Content-Type: application/json" -X POST -d '{...}' http://localhost:3000/api/...
```

On Windows use `curl.exe` (not the PowerShell alias) with the same flags, or `Invoke-WebRequest -SessionVariable s`.

## Handoffs

`docs/track-a-handoff.md` (backend proof) and `docs/track-b-handoff.md` (student screens, with screenshots
in `docs/screenshots/`).

Never use production credentials, database URLs, API keys or signing keys in CI or committed files.

## v3 release verification

- CI PostgreSQL uses `127.0.0.1:55432/academic_twin_acceptance`, matching the real-database test guard.
- CI migrates the fresh database before tests and verifies that no real-database test was skipped.
- Native Prisma engine verification requires a machine that can download Prisma binaries; commands are documented in `docs/track-a-handoff.md`.
- Groq is environment-driven. An absent key returns an honest 503 state, never a fabricated reply.
- Mobile and real-provider browser verification are manual actions if Playwright and Groq access are unavailable in the local environment.
