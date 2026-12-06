# AI Academic Digital Twin

AI Academic Digital Twin is a Next.js App Router, TypeScript, Prisma/PostgreSQL,
FastAPI, and LangGraph application.

## Setup

1. Copy `.env.example` to `.env` and replace placeholder secrets.
2. Install and generate:
   ```powershell
   npm ci
   npx prisma generate
   npx prisma migrate deploy
   ```
3. Start PostgreSQL and seed the database as needed:
   ```powershell
   npx prisma db seed
   npm run dev
   ```
4. Start the ML service:
   ```powershell
   cd ml
   python -m venv .venv
   .\.venv\Scripts\Activate.ps1
   python -m pip install -r requirements.txt pytest
   python -m uvicorn server:app --host 127.0.0.1 --port 8000
   ```

## Validation

```powershell
npm test
npx tsc --noEmit
npm run build
npm audit --omit=dev
```

For ML tests:

```powershell
cd ml
python -m unittest discover -s tests -v
```

Never use production credentials, database URLs, API keys, or signing keys in
CI or committed files.
