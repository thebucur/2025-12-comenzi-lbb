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
```

From `backend` run `npm run prisma:generate`, `npm run db:deploy`, then `npm run dev`. From `frontend` run `npm run dev`. The development proxy forwards `/api` and `/uploads` to localhost on port 5000 unless `VITE_API_URL` is set. Use the same origin for a phone on a trusted network. Loopback-only servers are accessible on the local computer only.

Log in at `/admin`. Create each store with a separate password and enable its pickup location. Confirm its login at `/` and check the available pickup locations. The initial password is used only when creating the administrator. Remove it from the environment after setup. To intentionally reset the administrator password, set a new `LBB_INITIAL_ADMIN_PASSWORD` for one run of `npm run admin:recover` in `backend`. This revokes administrator sessions. Existing accounts with the old default password require a password change. New passwords need at least eight characters for a store or twelve for the administrator and at most 72 UTF-8 bytes.

## Database and release checklist

- Back up PostgreSQL and the uploads volume. Rehearse on a copy. Inspect case-insensitive duplicate usernames and historical orders with ambiguous authors. Unmatched orders remain accessible to the administrator.
- Run `npm run db:deploy` in `backend`. Empty schemas use `prisma/baseline.sql` at the June 2026 schema because the original initial migration is incomplete. Existing installations must have an applied migration history through `20260625120000_add_photo_is_other_products`. If this is missing, verify schema and data against the baseline on a copy before reconciling migration history. Never mark migrations applied without verifying their effects.
- Use one shared, stable `ORDER_EDIT_SESSION_SECRET` on all instances. Set production `VITE_API_URL` to the backend origin and configure persistent storage via `STORAGE_BASE` or `RAILWAY_VOLUME_MOUNT_PATH`. Configure Gmail OAuth and the order recipient in the admin panel or through `ORDER_RECIPIENT_EMAIL` before testing email delivery.
- Release backend and frontend together. Existing users must sign in again. Check `/health/db`, admin and store access, photo upload, PDF download, concurrent edits and logout across tabs. Docker and Railway run the migration script at startup.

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
