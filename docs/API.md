# PRAMAAN Backend API Reference

Base URL: `http://localhost:5000/api`

All protected routes accept either an `httpOnly` cookie (`pramaan_jwt`) set on login/register or an `Authorization: Bearer <token>` header.

Errors follow a consistent JSON shape (no stack traces are ever returned):
```json
{
  "error": {
    "message": "Human-readable error description",
    "code": "ERROR_CODE"
  }
}
```

---

## 1. Authentication

### `POST /api/auth/send-verification`
Validates the email syntax & DNS domain, blocks typo/non-existent domains and admin social bypasses, and issues a hashed 6-digit OTP (sent via SMTP when `SMTP_HOST` is configured, or returned as `devCode` in development).

**Request:**
```json
{
  "email": "riya.verma@gmail.com",
  "purpose": "register",
  "provider": "credentials"
}
```

### `POST /api/auth/register`
Registers a new standard user (`role: "user"`). Requires the 6-digit `code` from `/api/auth/send-verification`.

**Request:**
```json
{
  "name": "Riya Verma",
  "email": "riya.verma@gmail.com",
  "password": "Password123",
  "code": "482910"
}
```

**Response (`201 Created`):**
```json
{
  "token": "eyJhbGciOiJIUzI1NiIs...",
  "user": {
    "id": "usr-...",
    "name": "Riya Verma",
    "email": "riya.verma@example.com",
    "role": "user",
    "roleName": "User",
    "avatar": "R",
    "themeMode": "light"
  }
}
```

### `POST /api/auth/login`
**Request:**
```json
{
  "email": "officer.ankit@pramaan.gov.in",
  "password": "Admin@123"
}
```

**Response (`200 OK`):**
```json
{
  "token": "eyJhbGciOiJIUzI1NiIs...",
  "user": {
    "id": "usr-admin-ankit",
    "name": "Ankit Patel",
    "email": "officer.ankit@pramaan.gov.in",
    "role": "admin",
    "roleName": "Administrative Officer",
    "avatar": "A",
    "themeMode": "light"
  }
}
```

### `POST /api/auth/social`
Signs in (or creates) a `user` account using an OTP-verified Google, Microsoft, or GitHub email ID. Administrative Officer accounts (`admin`/`reviewer`) cannot use social login.

**Request:**
```json
{
  "provider": "google",
  "email": "riya.verma@gmail.com",
  "name": "Riya Verma",
  "code": "482910"
}
```

### `GET /api/auth/me`
Returns `{ "user": { ... } }` for the authenticated session.

### `POST /api/auth/logout`
Clears the session cookie and writes a `LOGOUT` audit entry. Returns `{ "ok": true }`.

---

## 2. Documents

### `POST /api/documents/upload`
Uploads up to 5 files (`multipart/form-data`, field name `files`; PDF/JPG/PNG; max 10 MB; verified via file magic bytes). Starts background screening and returns immediately with `status: "processing"`.

**Response (`201 Created`):**
```json
{
  "document": {
    "id": "doc-...",
    "ownerId": "usr-demo-ankit",
    "originalName": "certificate.pdf",
    "mimeType": "application/pdf",
    "size": 142310,
    "sizeFormatted": "139 KB",
    "fileKind": "PDF",
    "docType": "Certificate",
    "status": "processing",
    "uploadedAt": "2026-12-09T07:35:00.000Z"
  },
  "documents": [ ... ]
}
```

### `GET /api/documents`
Query parameters: `page` (default `1`), `limit` (default `10`), `search`, `status` (`all|pending|processing|passed|review|rejected`), `type`, `from`, `to`, `sort` (`uploaded_at_desc|uploaded_at_asc|name_asc|name_desc|status_asc`).

**Response (`200 OK`):**
```json
{
  "documents": [ ... ],
  "pagination": {
    "total": 10,
    "page": 1,
    "limit": 10,
    "totalPages": 1
  }
}
```

### `GET /api/documents/:id`
Returns full document details, `screening` result, and `reviews`.

### `GET /api/documents/:id/download`
Streams the original file with `Content-Disposition: attachment` and logs a `DOWNLOAD` audit entry.

### `DELETE /api/documents/:id`
Deletes the document record and stored file from disk, and logs a `DELETE` audit entry.

---

## 3. Screening & Officer Review

### `GET /api/screening/:documentId`
**Response (`200 OK`):**
```json
{
  "status": "review",
  "document": { ... },
  "screening": {
    "id": "scr-...",
    "documentId": "doc-...",
    "status": "review",
    "confidenceScore": 82,
    "extractedText": "...",
    "findings": [
      { "issue": "Missing permanent residential address in header section", "severity": "medium" }
    ],
    "summary": "Resume parsed successfully, but address is missing...",
    "screenedAt": "2026-12-09T07:35:01.000Z"
  }
}
```

### `POST /api/screening/:documentId/rescreen`
Re-queues asynchronous screening and returns `202 Accepted` `{ "ok": true, "documentId": "...", "status": "processing" }`.

### `POST /api/documents/:id/review`
Restricted to `reviewer` and `admin` roles.

**Request:**
```json
{
  "decision": "passed",
  "comment": "Verified original certificate against registry."
}
```

**Response (`200 OK`):**
Returns `{ "document": { ... } }` with updated `status` and appended entry in `reviews`.

---

## 4. Dashboard & Reports

### `GET /api/dashboard/stats`
**Response (`200 OK`):**
```json
{
  "total": 10,
  "screened": 5,
  "pending": 1,
  "flagged": 3,
  "changes": {
    "total": 133,
    "screened": 100,
    "pending": 100,
    "flagged": 100
  }
}
```

### `GET /api/dashboard/activity`
Returns 7-day buckets `{ "activity": [{ "date": "Dec 03", "isoDate": "2026-12-03", "passed": 1, "review": 0, "pending": 0 }, ...] }`.

### `GET /api/dashboard/recent`
Returns `{ "documents": [ ... ] }` (latest 5 accessible documents).

### `GET /api/reports/summary?from=&to=`
Returns aggregated `{ "summary": { "total", "passed", "review", "rejected", "pending", "donutBreakdown", "commonIssues", "trend" }, "documents": [...] }`.

### `GET /api/reports/export?format=csv|pdf&from=&to=`
Downloads a generated CSV or PDF verification summary report.

---

## 5. Audit Logs, Notifications, Search & Profile

### `GET /api/audit-logs?page=1&limit=20&action=&userId=&from=&to=`
Returns `{ "logs": [...], "pagination": { "total", "page", "limit", "totalPages" } }`.

### `GET /api/notifications`
Returns `{ "notifications": [...], "unreadCount": 2 }`.

### `PATCH /api/notifications/:id/read` & `PATCH /api/notifications/read-all`
Marks notification(s) as read.

### `GET /api/users/me` & `PATCH /api/users/me`
Reads or updates `name`, `email`, `currentPassword` + `newPassword`, `themeMode` (`light|dark|slate`), and `notificationPrefs`.

### `GET /api/search?q=degree`
Returns `{ "query": "degree", "results": [...] }`.
