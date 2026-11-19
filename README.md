# PRAMAAN - AI Document Screening & Verification System

PRAMAAN is an enterprise AI-powered document verification, OCR extraction, inconsistency detection, and compliance screening system.

## 🌟 Key Updates & Features

### 1. Dual-Role Authentication Portal (Login First)
Before accessing the system, users are greeted with the **PRAMAAN Sign In Portal** with two distinct role options:
- **Administrative Officer**:
  - Full administrative access
  - Rule management, full audit trail, decision overrides, and system settings
  - Default: `officer.ankit@pramaan.gov.in`
- **User** (Applicant / Document Submitter):
  - Document ingestion, upload tracking, personal verification status, and certificates
  - Default: `applicant.ankit@example.com`
- Includes quick 1-click role switcher buttons for instant demo testing, plus Sign Out / Switch Role in header and sidebar.

### 2. Clean Audit History
- All previous dummy history has been removed.
- Document History and Reports dynamically record documents screened in the session, maintaining an authentic audit trail.

### 3. Scanned Documents Registry in Reports
- **Reports** now includes a dedicated **"Scanned Documents Registry & Audit Entries"** section.
- Every document screened through PRAMAAN is automatically recorded with timestamp, submitter, AI confidence score, and status.

### 4. Interactive Status Cards & Filters (Passed, Needs Review, Rejected)
- Clicking on **Passed**, **Needs Review**, or **Rejected** (on the KPI metric cards or the Donut chart slices):
  - Automatically filters the registry to open and display the exact data corresponding to that status!
  - Users can view applicant details, OCR confidence, detected issues, and click **"View Details"** to open the full split-screen verification inspection view.

---

## 🚀 Running the Application

The live development server is running at:
- **Local URL**: [http://localhost:5173](http://localhost:5173)

Commands:
```bash
npm run dev       # Start Vite dev server on port 5173
npm run build     # Compile production build to dist/
npm run preview   # Preview production build
```
