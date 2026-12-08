# Grantly — Grant & Expense Management

Mobile-first web app (PWA) for recording grant funding, expenses with receipts, and internal transfers, with grant reports exported as PDF, Excel, CSV and ZIP.

Features: multiple grants with their own currencies, funding installments, expenses with camera receipts, transfers to team members, per-category budgets, optional approval workflow, recurring payment reminders, in-app notifications, offline saving with automatic upload, background report exports, dark mode, and an Owner-managed roles and permissions matrix.

## Stack

| Layer | Technology |
|---|---|
| Web | React 19, Vite, Tailwind CSS v4, TanStack Query, React Router, PWA |
| API | Node 22, Fastify 5, Zod, Drizzle ORM |
| Data | Supabase Postgres (private `app` schema with row-level security), Supabase Auth, Supabase Storage (private bucket) |
| Hosting | Vercel (web), Render (API) |

```
apps/api        Fastify API, SQL migrations, tests
apps/web        React PWA
packages/shared Zod schemas, permission catalogue, shared types
docs/           Development plan
```

## Security model

- Every API request verifies the Supabase access token (JWKS, ES256), loads the user and role from the database, and rejects deactivated users.
- Permissions live in the database per role and are managed by the Owner from **Team → Roles**. The Owner role is a protected system role.
- Each request runs in a transaction that sets `app.org_id` and switches to the `app_rls` role, so Postgres row-level security isolates organisations. Composite foreign keys stop cross-organisation references.
- Tables live in the `app` schema, which is not exposed through the Supabase REST API.
- Receipts are stored in a private bucket, re-encoded with metadata stripped, and opened only through 5-minute signed links. Every view is logged.
- Records are never hard-deleted. Edits, deletions and restores are recorded in the activity log.
- Helmet security headers, a CORS allow-list, rate limiting, upload size and type checks (magic numbers), and idempotency keys on expense creation.

## Local development

Requirements: Node 22+, pnpm 10, Docker (for tests).

```bash
pnpm install
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env
pnpm --filter @grantly/api db:migrate
pnpm --filter @grantly/api bootstrap -- --org "Org name" --name "Owner name" --email owner@example.com --currency USD --password 'a-strong-password'
pnpm dev:api
pnpm dev:web
```

The API runs at http://localhost:4000 and the web app at http://localhost:5173.

`bootstrap` creates the organisation, the Owner account, and the default roles, currencies, payment methods and categories. Everything after that is managed from the app.

## Tests

```bash
pnpm typecheck
pnpm --filter @grantly/api test
```

API tests start a disposable Postgres container, or use `TEST_DATABASE_URL` when set.

## Deployment

### API on Render

1. In Render, create a **Blueprint** from this repository. It reads `render.yaml`.
2. Set the secret variables: `DATABASE_URL` (Supabase session pooler, port 5432), `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `CORS_ORIGINS` (the Vercel URL), and `WEB_APP_URL` (the Vercel URL).
3. Migrations run automatically on every start.
4. Optional: `REPORT_DIR` sets where generated reports are kept for 24 hours (defaults to the system temp folder).
5. Email: Render's free plan blocks the usual mail ports (25, 465, 587), so the app sends through Brevo on port 2525. Set `SMTP_HOST=smtp-relay.brevo.com`, `SMTP_PORT=2525`, `SMTP_USER` (the Brevo SMTP login), `SMTP_PASSWORD` (the Brevo SMTP key) and `EMAIL_FROM` (a sender verified in Brevo, for example `Grantly <you@example.com>`). Invitations, password links and grouped update emails are then sent from that address. `EMAIL_MONTHLY_LIMIT` (default 2000) and `EMAIL_DAILY_LIMIT` (default 90) cap sending; every attempt is recorded in `app.email_log`. Without these variables the app still works and shows copyable links.

### Web on Vercel

1. Import the repository and set the **Root Directory** to `apps/web` (the framework preset is Vite).
2. Set `VITE_API_URL`, `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`.
3. `apps/web/vercel.json` adds the SPA rewrite and security headers.

### Supabase settings

- Authentication → Providers → Email: turn **off** "Allow new users to sign up". Users join only through invites.
- Authentication → URL configuration: set the Site URL to the Vercel URL.

### GitHub Actions

| Workflow | Purpose | Configuration |
|---|---|---|
| `ci.yml` | Typecheck, tests, builds | none |
| `keepalive.yml` | Keeps the free API instance and database awake during working hours | variable `API_URL` |
