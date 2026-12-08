# Development Plan

Source: Grant and Expense Management TRD v1.1 (8 December 2026).

TeraOpenScience reporting is due in January and March 2027, so Milestone 1 delivers the full core application plus the grant PDF report with embedded receipts. Milestone 2 completes the remaining TRD scope.

## Architecture

| Layer | Choice |
| --- | --- |
| Monorepo | pnpm workspaces: `apps/api`, `apps/web`, `packages/shared` |
| Frontend | React 19, Vite, TypeScript, Tailwind CSS, TanStack Query, React Router, react-hook-form + Zod, lucide icons, Inter, PWA (vite-plugin-pwa). Hosted on Vercel |
| Backend | Node.js 22, TypeScript, Fastify, Zod, Drizzle ORM (postgres-js), sharp, pdfkit. Hosted on Render Free |
| Database | Supabase PostgreSQL, tables in the private `app` schema (not exposed through the Data API), RLS enforced per organization through a restricted `app_rls` role |
| Auth | Supabase Auth (email + password, invite links). API verifies ES256 access tokens locally through JWKS |
| Files | Supabase Storage private bucket `receipts`, signed links valid 5 minutes |
| Tests | Vitest. Financial rules run against a real PostgreSQL in Docker |
| Ops | GitHub Actions: CI and keep alive ping |

## Security baseline (applies to every milestone)

- Secrets only in environment variables on hosting dashboards and GitHub secrets. The repository is public, so `.env*` and `credentials.txt` are ignored and never committed.
- Every request: JWT verification, active user lookup, role check, grant visibility check, Zod validation.
- Database second layer: every request runs inside a transaction with `SET LOCAL ROLE app_rls` and `app.org_id`, so RLS blocks cross organization rows even if a query forgets a filter. `anon` and `authenticated` have no grants on the `app` schema.
- Money is `numeric(14,2)`, rates `numeric(18,8)`, arithmetic with decimal.js or SQL, never floats. Balances only computed on the server.
- Uploads: magic number check, 10 MB limit, EXIF and GPS stripped, rotation fixed, re-encoded to JPEG 1600 px q75, stored under `org/grant/expense/random`.
- Helmet headers, strict CORS allow list, rate limiting, idempotency keys, soft delete with audit trail, activity log for every write.

## Milestone 1: Core application and grant PDF report

1. Repository, tooling, CI, environment templates.
2. Database schema for all TRD tables (section 13), RLS, seed categories, bootstrap script for the owner account.
3. Auth and team: sign in, password reset, invite by email (with copyable invite link fallback), roles (Owner/Admin, Manager, Team Member, Viewer), deactivate member.
4. Grants: create, edit, status, visibility (all members or assigned members), separate records per grant.
5. Funding installments with optional proof of payment.
6. Expenses: single page form, amount first, currency with saved exchange rate, category chips, paid by, multiple receipts captured or uploaded in the same save, client and server compression, idempotency, insufficient funds block with admin override reason, edit, soft delete, restore.
7. Transfers to members or suppliers, tracked separately from expenses; funds held per member.
8. Categories management (add, rename, deactivate).
9. Dashboard (combined and per grant): received, spent, remaining, transferred, utilization, unreceived funding, category breakdown, missing receipt alerts, recent transactions, quick actions, grant switcher.
10. Transactions list with search and filters (grant, category, member, date, amount, receipt status) and missing receipt indicator. Full screen receipt viewer with zoom.
11. Activity history.
12. Reports: grant PDF with summary, transaction table, receipt documentation section and final totals page, streamed one receipt at a time, recorded in `report_exports`.
13. Settings: storage and database usage with 70 and 90 percent warnings, upload block when the free limit is reached.
14. PWA manifest and service worker, responsive layout (bottom bar on mobile, sidebar on desktop).
15. Automated tests for every business rule in TRD section 18 that M1 covers.
16. Ops: CI workflow, keep alive workflow, Render blueprint, Vercel config.

## Milestone 2: Financial management and reporting completion (delivered)

1. Exports: PDF, Excel (summary, expenses, funding, transfers and category sheets), CSV, and ZIP (PDF, Excel, CSV and every receipt file in folders). Consolidated all-grant report in PDF, Excel and CSV. Missing-receipts-only export through the receipt filter. Spreadsheet formula injection is neutralised.
2. Budgets per category per grant with planned versus actual, amount waiting for approval, and alerts at the organisation warning and critical thresholds.
3. Optional approval workflow per grant: Draft, Submitted, Approved, Rejected. Only approved or recorded expenses count. Nobody approves an expense they recorded or paid, except the Owner. Rejections need a reason. Funds are checked again at approval.
4. Recurring expense reminders (weekly, monthly, quarterly, yearly) with Record, Skip and Stop. Recording from a reminder moves it to the next date.
5. In-app notifications for approvals, rejections, budget alerts, due payments and finished reports, with an unread badge.
6. Offline queue: an expense saved without a connection is stored on the device with its receipts and uploads automatically, shown as Pending upload. The idempotency key prevents duplicates.
7. Background export jobs with progress, a notification when ready, automatic download, and files kept for 24 hours.
8. Dark mode (match device, light, dark) saved per device.
9. New permissions in the catalogue, assignable by the Owner: approve expenses, plan budgets, manage recurring reminders.

Not included, by decision or because an outside account is needed:

- Database and receipt backups: removed at the owner's request.
- Email: delivered through Brevo SMTP on port 2525 (invitations, password links, and a grouped update email for approvals, budgets and due payments), capped at 2000 a month and 90 a day. Each person can switch update emails off in their profile.
- Cloudflare R2 overflow storage and UptimeRobot monitoring: need those accounts. The keep-alive workflow pings the API.

## Open confirmations from the TRD

- App name and exact accent colour: working name "Grantly", accent `#0F766E` as specified.
- Android or iPhone camera testing: the camera input uses the standard `capture` attribute that works on both.
