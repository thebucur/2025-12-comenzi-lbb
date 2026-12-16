# Cake Ordering Wizard System

A multi-step wizard application for cake ordering with dark mode UI, backend API for order management, QR code scanning for photo uploads, and PDF generation.

## Tech Stack

**Frontend:**
- React with Vite + TypeScript
- React Router for navigation
- Tailwind CSS for styling (dark mode theme)
- React Context API for state management
- html5-qrcode for QR code scanning
- Google Speech-to-Text for voice transcription

**Backend:**
- Node.js with Express + TypeScript
- PostgreSQL database with Prisma ORM
- Multer for file uploads
- PDFKit for PDF generation
- Gmail OAuth for email delivery

## Project Structure

```
project-root/
├── frontend/          # React frontend application
├── backend/          # Node.js backend API
└── README.md
```

## Local setup

Use Node.js 20 and a local PostgreSQL database. Install dependencies with `npm ci` in both `backend` and `frontend`. Create an untracked `backend/.env` with the following values. Replace the placeholders with local secrets.

```dotenv
DATABASE_URL=postgresql://user:password@127.0.0.1:5432/cake_ordering?schema=public
HOST=127.0.0.1
PORT=5000
ORDER_EDIT_SESSION_SECRET=<random secret of at least 32 characters>
LBB_INITIAL_ADMIN_PASSWORD=<unique administrator password of at least 12 characters>
LBB_INITIAL_LAB_PASSWORD=<separate laboratory password of at least 12 characters>
```

From `backend` run `npm run prisma:generate`, `npm run db:deploy`, then `npm run dev`. From `frontend` run `npm run dev`. The development proxy forwards `/api` and `/uploads` to localhost on port 5000 unless `VITE_API_URL` is set. Use the same origin for a phone on a trusted network. Loopback-only servers are accessible on the local computer only.

Log in at `/admin` for account management. Create each store with a separate password and enable its pickup location. Confirm its login at `/`. The initial secrets only apply to new accounts. Remove them after setup. To reset a protected account, supply its own initial password variable for one run of `npm run admin:recover` or `npm run lab:recover` in `backend`. This revokes sessions for that account. Existing accounts with the old default password require a password change. Use at least eight characters for a store or twelve for a protected account, up to 72 UTF-8 bytes.

## Roles and Christmas stock

The role determines permissions. The location determines which physical stock an operation uses. `admin` and `LABORATOR` both reference location `lab`, with exactly one balance per product there.

| Account | Sign in | Christmas operations |
| --- | --- | --- |
| ADMIN | `/admin/operatiuni?tab=cozonaci` | Read schedules, balances, production needs, summaries and archived reports. |
| LABORATORY | `/cozonaci` | Manage production, stock counts, preparation, shipments, reports, handovers and orders. Record and reverse walk-in sales against central stock, which cannot go below zero. |
| STORE | `/cozonaci` | Take orders, handle own pickups, record and reverse own walk-in sales. |

A lab pickup deducts stock on handover. Courier orders deduct it on dispatch. A lab pickup cannot be dispatched, allocated or queued for shop replenishment. An early shop handover still uses shelf stock and needs replenishment.

The roles migration preserves historic shop IDs, invalidates old sessions and creates a single pickup and production location. If an older installation has already recorded Christmas transactions under a separate LABORATOR shop ID, migration stops before committing. Reconcile those records with the physical count on a copy first. Renaming a store login leaves the location name intact.

## Database and release checklist

- Back up PostgreSQL and the uploads volume. Rehearse on a copy. Inspect case-insensitive duplicate usernames and historical orders with ambiguous authors. Unmatched orders remain accessible to the administrator.
- Run `npm run db:deploy` in `backend`. Empty schemas use `prisma/baseline.sql` at the June 2026 schema because the original initial migration is incomplete. Existing installations must have an applied migration history through `20260625120000_add_photo_is_other_products`. If this is missing, verify schema and data against the baseline on a copy before reconciling migration history. Never mark migrations applied without verifying their effects.
- Use one shared, stable `ORDER_EDIT_SESSION_SECRET` on all instances. Set production `VITE_API_URL` to the backend origin and configure persistent storage via `STORAGE_BASE` or `RAILWAY_VOLUME_MOUNT_PATH`. Configure Gmail OAuth and the order recipient in the admin panel or through `ORDER_RECIPIENT_EMAIL` before testing email delivery.
- Release backend and frontend together. Existing users must sign in again. Check `/health/db`, admin and store access, photo upload, PDF download, concurrent edits and logout across tabs. Docker and Railway run the migration script at startup.

### One-time upgrade from e4c802b

1. Confirm this is a dedicated application schema. Check for consumers of direct Supabase access. The API uses Prisma as the table owner. The protection SQL revokes table access for public clients, restricts future grants by that owner and enables RLS when the Supabase API roles exist. Keep configuration and credentials outside the repository.
2. With the archived `backend/prisma/schema.prisma` from e4c802b saved as `production.prisma`, run `node scripts/deploy-db.js --check-legacy /path/to/production.prisma` from the candidate backend. This checks the pinned reference and Prisma schema diff without writing. Review custom SQL objects, permissions and data separately.
3. During the approved maintenance window, finish uploads, pause writes and disable automatic restarts of the old image. Refresh and verify both backups. Set the session secret, verify the target and use the schema owner through the session connection. Run `node scripts/deploy-db.js --adopt-legacy /path/to/production.prisma` once. It repeats the checks, protects existing tables, records the nine historical migrations and deploys pending migrations. Inspect failed migrations before retrying. Normal startup never adopts an existing unversioned schema.
4. Verify migration status, row counts, assignments, RLS and API grants. Use the one-time admin recovery command only for an explicitly authorized rotation. Check access before reopening writes. Future automatic deployments must use the same tested commit on both services.
5. For a failed cutover, pause writes and take a new backup. The original Docker image runs a destructive schema sync on boot. Use the recovery build based on e4c802b that skips both schema sync and seeding. Apply `scripts/restore-legacy-location.sql` from the candidate as the owner before starting the recovery build. Keep the recovered system in maintenance until the data and access checks pass. The legacy application cannot interpret new cake metadata or stock operations. Reconcile any changes made under the old version before moving forward again.

## Verification

Run the TypeScript checks and production builds from the respective packages. The backend integration tests require a **disposable** PostgreSQL database whose name begins with `lbb_verify` on 127.0.0.1. Start a test server with isolated storage and no email credentials. Set `LBB_TEST_API` to its loopback API URL and use the exact same `DATABASE_URL` for the tests. Tests change fixture passwords and orders. Run from `backend` with `node --import tsx --test --test-concurrency=1 tests/*.integration.ts` in a shell that expands wildcards.

## Features

- Multi-step wizard with progress tracking
- Dark mode UI with neon pink accents
- QR code scanning for photo uploads
- Photo upload with compression
- PDF generation with order details and photos
- Email delivery of PDFs
- Order management and reporting backend
- Admin interface for viewing orders
- Multi-instance support with centralized order numbering
- Romanian language throughout
- Voice transcription with Web Speech API

## License

MIT
