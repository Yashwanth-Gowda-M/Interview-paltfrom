# TalentGrid Architecture & Operations Guide

## 1. Microservices & Monorepo Overview

TalentGrid is organized as a modular monorepo separating frontend workspaces (`src/`), API Gateway & WebSocket Hub (`apps/api-gateway/`), 15 domain-owned backend microservices (`services/*`), shared platform contracts (`packages/*`), and database migrations (`database/`).

```mermaid
flowchart TB
  Client[React + Vite + Monaco SPA] -->|REST /api/v1/*| GW[API Gateway + Rate Limiter + CSRF]
  Client -->|WSS /ws/interview| WS[WebSocket Signaling & Sync Hub]
  GW --> ID[Identity Service]
  GW --> ORG[Organization Service]
  GW --> USR[User Service]
  GW --> CAND[Candidate Service]
  GW --> JOB[Job Service]
  GW --> QB[Question Bank Service]
  GW --> INT[Interview Service]
  GW --> MTG[Meeting Service]
  GW --> QD[Question Delivery Service]
  GW --> ASM[Assessment Service]
  GW --> EVAL[Evaluation / Criteria Engine]
  GW --> NOTIF[Notification Service]
  GW --> REP[Reporting Service]
  GW --> AN[Analytics Service]
  GW --> AUD[Audit Service]
  ID & INT & QD & ASM & EVAL --> OUTBOX[(events.outbox)]
  MTG -->|Optional SFU JWT| LK[LiveKit Cloud]
  NOTIF -->|Transactional Email| RES[Resend API]
```

## 2. Entity-Relationship Model (Domain-Isolated Schemas)

```mermaid
erDiagram
  ORGANIZATIONS ||--o{ MEMBERSHIPS : has
  USERS ||--o{ MEMBERSHIPS : belongs_to
  ORGANIZATIONS ||--o{ JOB_PROFILES : owns
  ORGANIZATIONS ||--o{ CANDIDATES : tracks
  ORGANIZATIONS ||--o{ QUESTIONS : curates
  QUESTIONS ||--o{ QUESTION_VERSIONS : versions
  CANDIDATES ||--o{ INTERVIEWS : scheduled_for
  JOB_PROFILES ||--o{ INTERVIEWS : targets
  INTERVIEWS ||--|| MEETING_ROOMS : opens
  INTERVIEWS ||--o{ PUBLISHED_QUESTIONS : delivers
  PUBLISHED_QUESTIONS ||--o| CANDIDATE_ANSWERS : receives
  PUBLISHED_QUESTIONS ||--o{ QUESTION_EVALUATIONS : scored_by
  INTERVIEWS ||--o| INTERVIEW_RESULTS : evaluated_by
  INTERVIEWS ||--o| HIRING_DECISIONS : finalized_by
```

## 3. Passwordless Resend Email OTP & Session Flow

1. Client posts email to `POST /api/v1/auth/otp/request`.
2. Identity Service generates a CSPRNG 6-digit OTP, stores an HMAC-SHA256 salted hash in `identity_otp_tokens` with 10-minute expiry, cooldown, and 5-attempt cap, and dispatches the email via Resend (`RESEND_API_KEY`) or returns an explicit sandbox preview OTP when running without an external key.
3. Client submits OTP (plus TOTP code if MFA is enabled) to `POST /api/v1/auth/otp/verify`.
4. Identity Service validates single-use hash, issues an opaque 256-bit session token, stores its SHA-256 hash in `identity_sessions`, and sets an `HttpOnly`, `SameSite=None`, `Partitioned` session cookie alongside Bearer fallback for iframe compatibility.
5. `POST /api/v1/auth/logout` with `{ allSessions: true }` revokes all active user sessions across every device.

## 4. Interview Lifecycle & Candidate Confidentiality

- **Waiting Room & Meeting Authorization**: `POST /api/v1/meetings/:id/token` validates organization membership and ensures candidates can only join their own scheduled interview.
- **Snapshot Immutability**: Publishing a question copies its text, rubric, and marks into `qd_published_questions.snapshot_json` so later edits in the Question Bank never alter historical interviews.
- **API-Level Candidate Stripping**: `sanitizeSnapshotForRole()` removes `expectedAnswer`, `alternativeAnswers`, and `evaluationRubric` before any candidate API response or WebSocket broadcast, and `GET /api/v1/assessments/:id` returns `403 FORBIDDEN` to candidates.

## 5. Deterministic Selection Criteria Engine

- Module rule weightages are strictly validated at creation time to sum to `100%`.
- Coverage guards evaluate `minimumEvaluatedQuestions` and `minimumAssessmentCoveragePct` before grading pass/fail, yielding `Insufficient Assessment` when threshold coverage is unmet.
- Multi-interviewer scores aggregate by `average` or panel `weighted` average, with blind panel isolation hiding peer grades until submission.
- Hiring Manager overrides against the automated outcome require a written justification (`overrideReason` >= 8 chars) and are written to immutable `audit_logs`.

## 6. External Service Setup & Infrastructure Tradeoffs

| Service | Purpose | Free-Tier Limits | Production Config |
|---|---|---|---|
| **Node 22 SQLite / Supabase PostgreSQL** | Durable relational store | Embedded SQLite runs locally at $0; Supabase Free Tier: 500MB DB, 50K MAU | Apply `database/migrations/001_supabase_postgresql_schemas.sql` + `database/policies/002_rls_tenant_isolation.sql` |
| **Resend** | OTP & Interview email delivery | Free Tier: 3,000 emails/mo, 100/day | Set `RESEND_API_KEY` & `RESEND_FROM_EMAIL` |
| **WebRTC WS / LiveKit** | Video, audio & screen sharing | Native WebRTC P2P costs $0; LiveKit Cloud Free Tier: 100 concurrent participants | Set `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET` |
| **Vercel / Node Container** | Frontend & API Gateway hosting | Vercel Hobby free for personal/dev; Pro for commercial SLAs | `vercel.json` + `npm run start` |
