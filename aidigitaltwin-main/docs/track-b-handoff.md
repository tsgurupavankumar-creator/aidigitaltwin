# Track B — Student screens handoff

**Status (2026-12-07): B1–B8 done.** All screens below were driven in a real Chromium browser (Playwright)
against `npm run build && npm start`, signed in through the real login forms, on the seeded disposable
database. Every value on the screenshots comes from the database; nothing is mocked. The walkthrough also
fails if any page shows a raw database id. Log: `docs/verification/9-browser-walkthrough.txt`
(24 checks, 0 page errors, 0 dialogs).

Demo data: `README.md` → "Demo data". Student `24BCE2032` (DOB 2005-03-10), faculty `FAC001`.

## Screens

| # | Screen | File | Status | Screenshot |
|---|---|---|---|---|
| B1 | Twin dashboard: pinned "What should I do next?" with the real reason code (`PREREQUISITE_GAP`…), who explained it (rules or AI workflow), the learning path by concept name, insufficient-evidence notice | `src/app/student/dashboard/page.tsx`, `src/components/student/TwinStates.tsx` | Done | `screenshots/01-dashboard.png` |
| B2 | Syllabus tree: Unit → Chapter → Topic → Subtopic from the active version, ORPHANED hidden, "Gaps only", expand/collapse | `src/app/student/courses/[courseId]/syllabus/page.tsx` | Done | `02-syllabus-tree.png`, `03-syllabus-gaps-only.png` |
| B3 | Concept detail: mastery, confidence, evidence, faculty resources (safe links only), Start learning / Take quiz / Ask AI tutor; explicit empty state with a working **Request resources** button | `src/app/student/courses/[courseId]/concepts/[nodeId]/page.tsx` | Done | `04-concept-sql.png`, `05-concept-recovery-requested.png`, `06-concept-joins-insufficient-evidence.png`, `16-concept-recovery-after-faculty.png` |
| B4 | AI tutor + `MessageBubble`: real Groq replies only; without a key it shows "AI tutor is not configured. No fabricated response was generated." The dev fallback and its banner were removed | `src/app/student/tutor/[nodeId]/page.tsx`, `src/components/tutor/MessageBubble.tsx` | Done | `07-tutor-xss-safe.png` |
| B5 | Quiz result: real before/after per concept (mastery, confidence, evidence count, status) and the deltas; "first evidence" when there was none before; pending-projection notice | `src/app/student/quizzes/[quizId]/result/page.tsx` | Done | `08-quiz-list-for-sql.png`, `09-quiz-submitted.png`, `10-quiz-result-before-after.png` |
| B6 | Twin graph: layered prerequisite graph; concepts changed by the latest learning event are highlighted, with the event time | `src/app/student/courses/[courseId]/twin/page.tsx` | Done | `11-twin-graph.png` |
| B7 | Navigation between all of the above (tab bar on the twin screens, back links and action buttons elsewhere, Take quiz → quizzes for that concept → result → graph) | all of the above | Done | every screenshot |
| — | Diagnostic: starting check / refresh check with real mapped questions; targets shown by name | `src/app/student/diagnostic/page.tsx` | Done | `12-diagnostic.png` |
| — | Error state, loading state | shared `TwinStates` components | Done | `13-state-error.png`, `14-state-loading.png` |
| — | **Faculty** learning resources: concept list with resource counts and open student requests; add/edit/remove | `src/app/faculty/courses/[courseId]/resources/page.tsx` (linked from the faculty course page) | Done | `15-faculty-resources.png` |

### Proven end to end in the browser

1. **Before/after is real.** Database evidence counts before the quiz: ER Model 2, Indexing 2,
   Normalization 2, SQL 4. After: 3, 3, 3, 5, and Transactions 1 (first evidence). The result page shows
   exactly these (screenshot 10).
2. **Faculty → student loop.** The student clicks *Request resources* on Recovery → one
   `RESOURCE_REQUEST` event in the database → the faculty page shows "open student request" → faculty adds a
   note → it appears on the student's Recovery page (screenshots 05, 15, 16).
3. **XSS.** Sending `<script>alert(1)</script> <img src=x onerror=alert(2)>` to the tutor displays it as
   text; 0 script/img elements created, 0 alert dialogs (screenshot 07). Unit tests `22A–22C` cover all payloads.
4. **No raw ids.** Breadcrumbs, the learning path and diagnostic targets show names; references are shortened
   to 8 characters.

## `MessageBubble` contract

```tsx
import { MessageBubble } from '@/components/tutor/MessageBubble';
<MessageBubble role="user" | "assistant" content={string} />
```

No `dangerouslySetInnerHTML`, `innerHTML` or `document.write` (enforced by `npm run security:gate`); no
`href`/`src` built from message content. `**bold**`, `` `code` ``, `- `/`* ` bullets and line breaks are
rendered as React elements; everything else is text.

## Click-through demo script

1. `/login/student` → 24BCE2032 → **Twin Dashboard**. Read the "What should I do next?" card.
2. Click **CS301** → **Syllabus tree**. Toggle **Gaps only**. Click **SQL**.
3. On SQL: see the faculty resources. Click **Take quiz** → the list shows quizzes covering SQL → take
   *CS301 Quiz 1* → **View concept mapping & next recommendation →** → before/after cards.
4. **Updated Twin Graph** → highlighted concepts are the ones the quiz changed.
5. Back to the syllabus → **Recovery** (no resources) → **Request resources**.
6. Sign in as `FAC001` → Courses → CS301 → **Learning resources** → Recovery shows the request → add a note.
7. As the student, reopen Recovery: the note is there.
8. **Ask AI tutor** on any concept; with `GROQ_API_KEY` set you get a real reply, without it an honest error.

## Verification

| Check | Result |
|---|---|
| `npm run security:gate` | Pass |
| `npx tsc --noEmit` | 0 errors |
| `npm run build` | Pass |
| `npm test` | 288 / 288 pass, 0 skipped |
| Browser walkthrough (`9-browser-walkthrough.txt`) | 16 screenshots, 24 checks, 0 page errors |

## Known limits

- The tutor needs `GROQ_API_KEY`; the screenshot shows the honest not-configured state.
- V3 mobile widths (360/390/768 px) and real Groq browser verification require manual Playwright execution in a machine with a configured browser, database and provider key.
