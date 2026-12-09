# PRAMAAN — Document Screening & Verification Portal

PRAMAAN is a full-stack document screening and verification portal built with React (Vite + Tailwind CSS) on the frontend and Node.js + Express + SQLite (`better-sqlite3`) in `/backend`.

---

## Folder Structure

```text
PRAMAAN/
├── backend/
│   ├── app.js                  # Express app, Helmet, CORS, Morgan, route mounting
│   ├── server.js               # HTTP server entrypoint
│   ├── package.json            # scripts: dev, start, seed
│   ├── .env.example            # Backend environment template
│   ├── db/
│   │   ├── database.js         # SQLite connection (WAL + FK enabled)
│   │   ├── schema.js           # Portable SQL schema (users, documents, screening_results, reviews, audit_logs, notifications)
│   │   └── seed.js             # Seeds admin, demo user, sample documents, results, reviews, audit logs, notifications
│   ├── controllers/            # Request handlers for auth, documents, screening, dashboard, reports, audit, notifications, users, search
│   ├── routes/                 # Express routers with Zod validation & role checks
│   ├── services/
│   │   ├── screeningService.js # pdf-parse + tesseract.js OCR + Gemini API (with rule-based fallback) + async job queue
│   │   ├── reportService.js    # CSV & PDF report generators
│   │   ├── auditService.js     # Centralized audit log writer
│   │   └── notificationService.js
│   ├── middleware/             # JWT auth + cookie/Bearer support, role guard, Zod validator, Multer upload, rate limiters, error handler
│   ├── utils/                  # Magic-byte signature detector, formatters, AppError
│   └── uploads/                # Non-public directory for randomly named uploaded files
├── docs/
│   └── API.md                  # Full API reference with example requests and responses
├── src/                        # React (Vite) frontend
├── .env.example                # Frontend env template (VITE_API_URL)
└── package.json                # Root scripts to run backend + frontend together
```

---

## Setup Steps

### 1. Configure Environment Variables

**Backend (`backend/.env`):**
```bash
cp backend/.env.example backend/.env
```

**Frontend (`.env`):**
```bash
cp .env.example .env
```

### 2. Install Dependencies

```bash
# Install root (frontend) dependencies
npm install

# Install backend dependencies
cd backend
npm install
cd ..
```

### 3. Seed the Database

```bash
cd backend
npm run seed
```

Seeded accounts created:
- **Administrative Officer (`admin`)**: `officer.ankit@pramaan.gov.in` / `Admin@123`
- **Demo User (`user`)**: `ankit.sharma@gmail.com` / `User@123`

### 4. Start Backend & Frontend

Run in two terminals, or run both from the root:

```bash
# Option A: Separate terminals
cd backend && npm run dev   # http://localhost:5000
npm run client              # http://localhost:5173

# Option B: Both together from project root
npm run dev
```

---

## Environment Variables

### Backend (`backend/.env`)

| Variable | Default | Description |
|---|---|---|
| `PORT` | `5000` | Port for the Express API server |
| `NODE_ENV` | `development` | Runtime environment (`development` / `production`) |
| `CLIENT_ORIGIN` | `http://localhost:5173` | Allowed CORS origin(s) with credentials |
| `JWT_SECRET` | *(dev fallback)* | Secret key used to sign JWT tokens |
| `JWT_EXPIRES_IN` | `7d` | JWT expiration duration |
| `COOKIE_SECURE` | `false` | Set `true` behind HTTPS |
| `DB_PATH` | `./db/pramaan.db` | SQLite database file path |
| `UPLOAD_DIR` | `./uploads` | Private directory for uploaded files |
| `MAX_FILE_SIZE_MB` | `10` | Maximum upload size per file (MB) |
| `GEMINI_API_KEY` | *(empty)* | Google Gemini API key; if empty, uses built-in rule-based fallback screener |
| `GEMINI_MODEL` | `gemini-2.0-flash` | Gemini model ID used for screening |
| `SMTP_HOST` / `SMTP_PORT` / `SMTP_USER` / `SMTP_PASS` / `SMTP_FROM` | *(empty)* | Optional SMTP settings for sending real 6-digit email verification OTPs (falls back to dev preview in non-production) |

### Frontend (`.env`)

| Variable | Default | Description |
|---|---|---|
| `VITE_API_URL` | `http://localhost:5000` | Base URL for backend API requests |

---

## API Endpoint Table

All endpoints are mounted under `/api` and return JSON (except file downloads). See [docs/API.md](./docs/API.md) for full request/response examples.

| Category | Method & Endpoint | Access | Description |
|---|---|---|---|
| Health | `GET /api/health` | Public | Server health check |
| Auth | `POST /api/auth/send-verification` | Public (rate-limited) | Validate email domain & issue 6-digit ownership verification code (`register` / `social`) |
| Auth | `POST /api/auth/register` | Public (rate-limited) | Register a new `user` account (requires 6-digit OTP) |
| Auth | `POST /api/auth/login` | Public (rate-limited) | Login and receive JWT (`httpOnly` cookie + token) |
| Auth | `POST /api/auth/social` | Public (rate-limited) | Sign in or create a `user` account with OTP-verified Google/Microsoft/GitHub email |
| Auth | `POST /api/auth/logout` | Authenticated | Clear auth cookie and record `LOGOUT` audit entry |
| Auth | `GET /api/auth/me` | Authenticated | Get currently authenticated user |
| Documents | `POST /api/documents/upload` | Authenticated (rate-limited) | Multipart upload (PDF/JPG/PNG, max 10 MB, magic-byte checked), starts async screening |
| Documents | `GET /api/documents` | Authenticated (`user`: own, `admin`/`reviewer`: all) | Paginated, searchable, filterable, sortable documents list |
| Documents | `GET /api/documents/:id` | Owner or `reviewer`/`admin` | Get single document + screening result + reviews |
| Documents | `GET /api/documents/:id/download` | Owner or `reviewer`/`admin` | Download original uploaded file & log `DOWNLOAD` audit |
| Documents | `DELETE /api/documents/:id` | Owner or `reviewer`/`admin` | Delete document record and stored file & log `DELETE` audit |
| Screening | `GET /api/screening/:documentId` | Owner or `reviewer`/`admin` | Fetch screening status, extracted text, findings, and summary |
| Screening | `POST /api/screening/:documentId/rescreen` | Owner or `reviewer`/`admin` | Re-enqueue async AI screening job |
| Review | `POST /api/documents/:id/review` | `reviewer` / `admin` only | Approve (`passed`) or reject (`rejected`) with optional comment |
| Dashboard | `GET /api/dashboard/stats` | Authenticated (role-scoped) | Total, screened, pending, flagged counts + % change vs prior 7 days |
| Dashboard | `GET /api/dashboard/activity` | Authenticated (role-scoped) | 7-day `passed`, `review`, `pending` counts |
| Dashboard | `GET /api/dashboard/recent` | Authenticated (role-scoped) | 5 most recent documents |
| Reports | `GET /api/reports/summary?from=&to=` | Authenticated (role-scoped) | Aggregated totals, breakdown percentages, trend, common issues, and documents |
| Reports | `GET /api/reports/export?format=csv\|pdf&from=&to=` | Authenticated (role-scoped) | Download CSV or PDF verification summary report |
| Audit Logs | `GET /api/audit-logs` | `user`: own, `admin`/`reviewer`: all | Paginated and filterable audit log stream |
| Notifications | `GET /api/notifications` | Authenticated | List user's notifications and unread count |
| Notifications | `PATCH /api/notifications/:id/read` | Authenticated | Mark one notification as read |
| Notifications | `PATCH /api/notifications/read-all` | Authenticated | Mark all user notifications as read |
| Profile | `GET /api/users/me` | Authenticated | Fetch user profile and preferences |
| Profile | `PATCH /api/users/me` | Authenticated | Update name, email, password, theme mode, or notification preferences |
| Search | `GET /api/search?q=` | Authenticated (role-scoped) | Search accessible documents by filename, type, extracted text, or summary |
