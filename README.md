# TalentGrid — Enterprise Interview Management & Assessment Platform

TalentGrid is a multi-tenant Interview Management, Live Technical Assessment, and Deterministic Selection Engine platform built with TypeScript, React 19, Tailwind CSS, Monaco Editor, WebRTC + WebSockets, Express API Gateway, and 15 domain-isolated microservices.

## Key Capabilities

- **Multi-Tenant RBAC**: Strict `organization_id` isolation across 7 core roles (`SUPER_ADMIN`, `ORG_ADMIN`, `HR_RECRUITER`, `HIRING_MANAGER`, `INTERVIEWER`, `CANDIDATE`, `AUDITOR`) plus custom tenant roles and granular permission claims.
- **Zero Demo Seed & First-Run Workspace Setup**: Clean production startup initializes only system RBAC role and permission definitions. On first launch (`GET /api/v1/auth/bootstrap-status`), complete the Initial Workspace Setup (`POST /api/v1/auth/bootstrap`) to register your first organization and Super Admin account.
- **Passwordless Email OTP + TOTP MFA**: Salted HMAC-SHA256 OTP tokens via Resend API (with local sandbox preview fallback when `RESEND_API_KEY` is unset), HttpOnly session cookies, and optional RFC 6238 TOTP MFA.
- **Full CRUD Management**: Create, inspect, edit, update, and archive/delete across Organizations, Departments, Team Members, Custom Roles, Job Profiles, Candidates, Questions & Collections, Interviews & Templates, Selection Criteria (versioned), Notification Email Templates, Grading Scales, and User Profiles.
- **Centralized Question Bank**: 5-level hierarchy (`Domain → Job Role → Module → Topic → Subtopic`), 15 question types, duplicate hash detection, versioning, favorites, collections, CSV/XLSX/JSON batch import, and XLSX export.
- **Live Interview Room**: Browser WebRTC video/audio, device switching, screen/window/tab sharing (`getDisplayMedia`), waiting room admission, real-time question publishing with immutable snapshots, question timers, Monaco code editor, live chat, and strict candidate data stripping.
- **Deterministic Selection Criteria Engine**: 100% module weightage validation, `Cleared` / `Not Cleared` / `Insufficient Assessment` logic, AND/OR rule traces, blind panel evaluation, and mandatory Hiring Manager override justifications.
- **Printable A4 Scorecards & Exports**: Print-ready scorecards (`@media print`), JSON/CSV/XLSX exports, analytics dashboards, and append-only audit logs.

## Quick Start

```bash
npm install
npm run dev       # Starts API Gateway, WebSocket hub, and Vite on http://localhost:3000
npm test          # Runs Vitest unit, security, RBAC, criteria, CRUD, and E2E API tests
npm run lint      # Runs TypeScript type checking
npm run build     # Builds production frontend assets
```

See `docs/ARCHITECTURE.md` and `database/migrations/` for PostgreSQL/Supabase schemas and RLS policies.
