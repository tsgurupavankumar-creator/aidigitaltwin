# Security Release Checklist

## Groq key handling

- Store `GROQ_API_KEY` only in a local `.env` or CI secret.
- Never put a real key in `.env.example`, tests, logs, documentation, screenshots or ZIP archives.
- `.env.example` uses an empty `GROQ_API_KEY=""`; the application also refuses placeholder secrets.
- Missing keys return `AI_UNAVAILABLE`/503 and never generate fabricated tutor or quiz replies.
- Provider requests use environment variables at request time.
- **Manual owner action:** revoke the previously exposed Groq key through the Groq console and replace it with a fresh key. Revoke it before public distribution.

## Repository and release scan

1. Run `npm run security:gate`.
2. Run `npm audit --omit=dev --json`.
3. Inspect `.gitignore`; never force-add `.env`, `.env.local` or database dumps.
4. Run the v3 release script and scan the extracted ZIP for `.env`, private keys, node modules and build caches.
5. Confirm placeholders remain in `.env.example`.

## Authentication and data

- Keep `JWT_SECRET`, `INTERNAL_SERVICE_SECRET` and `INTERNAL_SERVICE_TOKEN` at least 32 characters.
- Use a separate disposable database and credentials for CI.
- Do not use production credentials in seed or browser scripts.
- Preserve CSRF checks on non-GET mutations.
- Unsafe external resource URLs are blocked; external links are validated.
