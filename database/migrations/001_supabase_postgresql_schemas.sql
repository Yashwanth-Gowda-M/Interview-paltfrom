-- TalentGrid Interview Management & Assessment Platform
-- PostgreSQL / Supabase Migration 001: Domain-Isolated Microservice Schemas
-- Strict rule: Every microservice owns its dedicated PostgreSQL schema; no cross-schema foreign keys.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE SCHEMA IF NOT EXISTS identity;
CREATE SCHEMA IF NOT EXISTS organization;
CREATE SCHEMA IF NOT EXISTS "authorization";
CREATE SCHEMA IF NOT EXISTS candidate;
CREATE SCHEMA IF NOT EXISTS job;
CREATE SCHEMA IF NOT EXISTS question_bank;
CREATE SCHEMA IF NOT EXISTS interview;
CREATE SCHEMA IF NOT EXISTS meeting;
CREATE SCHEMA IF NOT EXISTS question_delivery;
CREATE SCHEMA IF NOT EXISTS assessment;
CREATE SCHEMA IF NOT EXISTS evaluation;
CREATE SCHEMA IF NOT EXISTS notification;
CREATE SCHEMA IF NOT EXISTS reporting;
CREATE SCHEMA IF NOT EXISTS audit;
CREATE SCHEMA IF NOT EXISTS events;

-- =========================================================================
-- 1. IDENTITY SCHEMA
-- =========================================================================
CREATE TABLE IF NOT EXISTS identity.users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  full_name TEXT NOT NULL,
  title TEXT DEFAULT '',
  phone TEXT DEFAULT '',
  is_super_admin BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  mfa_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  mfa_secret TEXT,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS identity.otp_tokens (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  email TEXT NOT NULL,
  otp_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  expires_at TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_ip TEXT DEFAULT 'unknown',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pg_otp_email ON identity.otp_tokens(email, created_at DESC);

CREATE TABLE IF NOT EXISTS identity.sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES identity.users(id) ON DELETE CASCADE,
  active_organization_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  user_agent TEXT DEFAULT '',
  ip_address TEXT DEFAULT '',
  expires_at TIMESTAMPTZ NOT NULL,
  revoked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pg_sessions_hash ON identity.sessions(token_hash);

-- =========================================================================
-- 2. ORGANIZATION SCHEMA
-- =========================================================================
CREATE TABLE IF NOT EXISTS organization.organizations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  slug TEXT NOT NULL UNIQUE,
  industry TEXT DEFAULT 'Technology',
  logo_url TEXT DEFAULT '',
  primary_color TEXT DEFAULT '#1D4ED8',
  default_timezone TEXT DEFAULT 'UTC',
  grading_scale_json JSONB NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS organization.departments (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organization.organizations(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  code TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(organization_id, code)
);

CREATE TABLE IF NOT EXISTS organization.memberships (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL REFERENCES organization.organizations(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  role_code TEXT NOT NULL,
  department_id TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(organization_id, user_id)
);

-- =========================================================================
-- 3. AUTHORIZATION SCHEMA
-- =========================================================================
CREATE TABLE IF NOT EXISTS "authorization".roles (
  id TEXT PRIMARY KEY,
  organization_id TEXT,
  code TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT DEFAULT '',
  is_system BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS "authorization".permissions (
  code TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  description TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS "authorization".role_permissions (
  role_id TEXT NOT NULL REFERENCES "authorization".roles(id) ON DELETE CASCADE,
  permission_code TEXT NOT NULL REFERENCES "authorization".permissions(code) ON DELETE CASCADE,
  PRIMARY KEY (role_id, permission_code)
);

-- =========================================================================
-- 4. CANDIDATE SCHEMA
-- =========================================================================
CREATE TABLE IF NOT EXISTS candidate.candidates (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  full_name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT DEFAULT '',
  current_designation TEXT DEFAULT '',
  total_experience_years NUMERIC(5,2) NOT NULL DEFAULT 0,
  relevant_experience_years NUMERIC(5,2) NOT NULL DEFAULT 0,
  applied_job_id TEXT,
  skills_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  resume_summary TEXT DEFAULT '',
  resume_url TEXT DEFAULT '',
  recruiter_remarks TEXT DEFAULT '',
  final_hiring_status TEXT NOT NULL DEFAULT 'New',
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pg_cand_org ON candidate.candidates(organization_id, final_hiring_status);

-- =========================================================================
-- 5. JOB SCHEMA
-- =========================================================================
CREATE TABLE IF NOT EXISTS job.job_profiles (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  job_code TEXT NOT NULL,
  title TEXT NOT NULL,
  department_name TEXT DEFAULT 'Engineering',
  employment_type TEXT DEFAULT 'Full-Time',
  experience_min_years INTEGER DEFAULT 0,
  experience_max_years INTEGER DEFAULT 20,
  mandatory_skills_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  preferred_skills_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  selection_criteria_id TEXT,
  status TEXT NOT NULL DEFAULT 'Open',
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(organization_id, job_code)
);

-- =========================================================================
-- 6. QUESTION BANK SCHEMA
-- =========================================================================
CREATE TABLE IF NOT EXISTS question_bank.questions (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  question_code TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  domain TEXT NOT NULL,
  job_role TEXT NOT NULL,
  module TEXT NOT NULL,
  topic TEXT NOT NULL,
  subtopic TEXT NOT NULL DEFAULT 'General',
  difficulty TEXT NOT NULL,
  question_type TEXT NOT NULL,
  expected_answer TEXT NOT NULL,
  alternative_answers_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  evaluation_rubric TEXT NOT NULL,
  max_marks NUMERIC(6,2) NOT NULL DEFAULT 10,
  weightage NUMERIC(6,2) NOT NULL DEFAULT 1,
  expected_duration_seconds INTEGER NOT NULL DEFAULT 300,
  priority TEXT NOT NULL DEFAULT 'Medium',
  is_mandatory BOOLEAN NOT NULL DEFAULT FALSE,
  is_critical BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  tags_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  code_snippet TEXT DEFAULT '',
  code_language TEXT DEFAULT 'plaintext',
  duplicate_hash TEXT NOT NULL,
  current_version INTEGER NOT NULL DEFAULT 1,
  interview_frequency INTEGER NOT NULL DEFAULT 0,
  created_by TEXT NOT NULL,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(organization_id, question_code)
);
CREATE INDEX IF NOT EXISTS idx_pg_qb_facets ON question_bank.questions(organization_id, domain, job_role, module, topic, difficulty);
CREATE INDEX IF NOT EXISTS idx_pg_qb_fts ON question_bank.questions USING GIN (to_tsvector('english', title || ' ' || description || ' ' || module || ' ' || topic));

CREATE TABLE IF NOT EXISTS question_bank.question_versions (
  id TEXT PRIMARY KEY,
  question_id TEXT NOT NULL REFERENCES question_bank.questions(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  snapshot_json JSONB NOT NULL,
  edited_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS question_bank.question_favorites (
  user_id TEXT NOT NULL,
  question_id TEXT NOT NULL REFERENCES question_bank.questions(id) ON DELETE CASCADE,
  organization_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, question_id)
);

CREATE TABLE IF NOT EXISTS question_bank.question_collections (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  name TEXT NOT NULL,
  job_role TEXT NOT NULL,
  description TEXT DEFAULT '',
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS question_bank.question_collection_items (
  collection_id TEXT NOT NULL REFERENCES question_bank.question_collections(id) ON DELETE CASCADE,
  question_id TEXT NOT NULL REFERENCES question_bank.questions(id) ON DELETE CASCADE,
  sort_order INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (collection_id, question_id)
);

-- =========================================================================
-- 7. INTERVIEW SCHEMA
-- =========================================================================
CREATE TABLE IF NOT EXISTS interview.interviews (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  interview_code TEXT NOT NULL,
  title TEXT NOT NULL,
  candidate_id TEXT NOT NULL,
  job_id TEXT NOT NULL,
  round_name TEXT NOT NULL,
  round_order INTEGER NOT NULL DEFAULT 1,
  scheduled_at_utc TIMESTAMPTZ NOT NULL,
  ends_at_utc TIMESTAMPTZ NOT NULL,
  duration_minutes INTEGER NOT NULL DEFAULT 60,
  timezone TEXT NOT NULL DEFAULT 'UTC',
  question_collection_id TEXT,
  selection_criteria_id TEXT,
  aggregation_mode TEXT NOT NULL DEFAULT 'average',
  blind_evaluation BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'Scheduled',
  invite_token_hash TEXT,
  invite_expires_at TIMESTAMPTZ,
  started_at TIMESTAMPTZ,
  ended_at TIMESTAMPTZ,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS interview.panels (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  interview_id TEXT NOT NULL REFERENCES interview.interviews(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL,
  is_lead BOOLEAN NOT NULL DEFAULT FALSE,
  weightage NUMERIC(6,2) NOT NULL DEFAULT 1.0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(interview_id, user_id)
);

CREATE TABLE IF NOT EXISTS interview.status_history (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  interview_id TEXT NOT NULL REFERENCES interview.interviews(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  changed_by TEXT NOT NULL,
  reason TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS interview.templates (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  name TEXT NOT NULL,
  job_role TEXT NOT NULL,
  round_name TEXT NOT NULL,
  duration_minutes INTEGER NOT NULL DEFAULT 60,
  default_collection_id TEXT,
  default_criteria_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =========================================================================
-- 8. MEETING SCHEMA
-- =========================================================================
CREATE TABLE IF NOT EXISTS meeting.rooms (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  interview_id TEXT NOT NULL UNIQUE,
  room_name TEXT NOT NULL UNIQUE,
  provider TEXT NOT NULL DEFAULT 'webrtc-ws',
  waiting_room_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS meeting.participants (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES meeting.rooms(id) ON DELETE CASCADE,
  participant_identity TEXT NOT NULL,
  display_name TEXT NOT NULL,
  role TEXT NOT NULL,
  admission_status TEXT NOT NULL DEFAULT 'waiting',
  joined_at TIMESTAMPTZ,
  left_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(room_id, participant_identity)
);

CREATE TABLE IF NOT EXISTS meeting.events (
  id TEXT PRIMARY KEY,
  room_id TEXT NOT NULL REFERENCES meeting.rooms(id) ON DELETE CASCADE,
  actor_identity TEXT NOT NULL,
  event_type TEXT NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =========================================================================
-- 9. QUESTION DELIVERY SCHEMA
-- =========================================================================
CREATE TABLE IF NOT EXISTS question_delivery.queues (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  interview_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_mandatory BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'Queued',
  added_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS question_delivery.published_questions (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  interview_id TEXT NOT NULL,
  source_question_id TEXT,
  parent_published_id TEXT,
  snapshot_json JSONB NOT NULL,
  module TEXT NOT NULL,
  topic TEXT NOT NULL,
  difficulty TEXT NOT NULL,
  question_type TEXT NOT NULL,
  max_marks NUMERIC(6,2) NOT NULL,
  weightage NUMERIC(6,2) NOT NULL DEFAULT 1,
  expected_duration_seconds INTEGER NOT NULL DEFAULT 300,
  is_mandatory BOOLEAN NOT NULL DEFAULT FALSE,
  is_critical BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'Published',
  published_by TEXT NOT NULL,
  published_at TIMESTAMPTZ NOT NULL,
  acknowledged_at TIMESTAMPTZ,
  answered_at TIMESTAMPTZ,
  timer_started_at TIMESTAMPTZ,
  extended_seconds INTEGER NOT NULL DEFAULT 0,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS question_delivery.candidate_answers (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  interview_id TEXT NOT NULL,
  published_question_id TEXT NOT NULL UNIQUE REFERENCES question_delivery.published_questions(id) ON DELETE CASCADE,
  candidate_id TEXT NOT NULL,
  answer_text TEXT DEFAULT '',
  code_content TEXT DEFAULT '',
  code_language TEXT DEFAULT 'plaintext',
  is_final BOOLEAN NOT NULL DEFAULT FALSE,
  submitted_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS question_delivery.code_submissions (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  interview_id TEXT NOT NULL,
  published_question_id TEXT NOT NULL,
  candidate_id TEXT NOT NULL,
  language TEXT NOT NULL,
  code_content TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS question_delivery.chat_messages (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  interview_id TEXT NOT NULL,
  sender_id TEXT NOT NULL,
  sender_name TEXT NOT NULL,
  sender_role TEXT NOT NULL,
  message_text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS question_delivery.events (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  interview_id TEXT NOT NULL,
  published_question_id TEXT,
  event_type TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =========================================================================
-- 10. ASSESSMENT SCHEMA
-- =========================================================================
CREATE TABLE IF NOT EXISTS assessment.question_evaluations (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  interview_id TEXT NOT NULL,
  published_question_id TEXT NOT NULL,
  interviewer_id TEXT NOT NULL,
  outcome_type TEXT NOT NULL,
  max_marks NUMERIC(6,2) NOT NULL,
  awarded_marks NUMERIC(6,2) NOT NULL CHECK (awarded_marks >= 0 AND awarded_marks <= max_marks),
  grade TEXT NOT NULL,
  technical_accuracy INTEGER NOT NULL DEFAULT 0,
  conceptual_understanding INTEGER NOT NULL DEFAULT 0,
  problem_solving INTEGER NOT NULL DEFAULT 0,
  practical_knowledge INTEGER NOT NULL DEFAULT 0,
  communication INTEGER NOT NULL DEFAULT 0,
  answer_completeness INTEGER NOT NULL DEFAULT 0,
  comments TEXT DEFAULT '',
  strengths TEXT DEFAULT '',
  weaknesses TEXT DEFAULT '',
  improvement_areas TEXT DEFAULT '',
  is_draft BOOLEAN NOT NULL DEFAULT FALSE,
  is_locked BOOLEAN NOT NULL DEFAULT FALSE,
  evaluated_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(published_question_id, interviewer_id)
);

CREATE TABLE IF NOT EXISTS assessment.interviewer_scorecards (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  interview_id TEXT NOT NULL,
  interviewer_id TEXT NOT NULL,
  recommendation TEXT NOT NULL,
  overall_remarks TEXT DEFAULT '',
  total_awarded NUMERIC(8,2) NOT NULL DEFAULT 0,
  total_max NUMERIC(8,2) NOT NULL DEFAULT 0,
  overall_percentage NUMERIC(5,2) NOT NULL DEFAULT 0,
  grade TEXT NOT NULL DEFAULT 'F',
  is_locked BOOLEAN NOT NULL DEFAULT FALSE,
  submitted_at TIMESTAMPTZ NOT NULL,
  UNIQUE(interview_id, interviewer_id)
);

CREATE TABLE IF NOT EXISTS assessment.evaluation_history (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  evaluation_id TEXT NOT NULL,
  interview_id TEXT NOT NULL,
  changed_by TEXT NOT NULL,
  previous_marks NUMERIC(6,2),
  new_marks NUMERIC(6,2),
  previous_outcome TEXT,
  new_outcome TEXT,
  reason TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =========================================================================
-- 11. EVALUATION / SELECTION CRITERIA SCHEMA
-- =========================================================================
CREATE TABLE IF NOT EXISTS evaluation.selection_criteria (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  name TEXT NOT NULL,
  job_role TEXT NOT NULL,
  overall_passing_score NUMERIC(5,2) NOT NULL DEFAULT 70,
  minimum_evaluated_questions INTEGER NOT NULL DEFAULT 4,
  minimum_assessment_coverage_pct NUMERIC(5,2) NOT NULL DEFAULT 50,
  max_failed_critical_questions INTEGER NOT NULL DEFAULT 0,
  skipped_denominator_policy TEXT NOT NULL DEFAULT 'include_in_denominator',
  current_version INTEGER NOT NULL DEFAULT 1,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS evaluation.selection_rules (
  id TEXT PRIMARY KEY,
  criteria_id TEXT NOT NULL REFERENCES evaluation.selection_criteria(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  module_rules_json JSONB NOT NULL,
  additional_rules_json JSONB NOT NULL,
  UNIQUE(criteria_id, version)
);

CREATE TABLE IF NOT EXISTS evaluation.criteria_versions (
  id TEXT PRIMARY KEY,
  criteria_id TEXT NOT NULL REFERENCES evaluation.selection_criteria(id) ON DELETE CASCADE,
  version INTEGER NOT NULL,
  snapshot_json JSONB NOT NULL,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS evaluation.interview_results (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  interview_id TEXT NOT NULL UNIQUE,
  criteria_id TEXT NOT NULL,
  criteria_version INTEGER NOT NULL,
  eligibility_status TEXT NOT NULL,
  overall_percentage NUMERIC(5,2) NOT NULL,
  weighted_percentage NUMERIC(5,2) NOT NULL,
  grade TEXT NOT NULL,
  module_breakdown_json JSONB NOT NULL,
  rule_results_json JSONB NOT NULL,
  coverage_json JSONB NOT NULL,
  evaluated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS evaluation.hiring_decisions (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  interview_id TEXT NOT NULL UNIQUE,
  candidate_id TEXT NOT NULL,
  automated_status TEXT NOT NULL,
  decision TEXT NOT NULL,
  is_override BOOLEAN NOT NULL DEFAULT FALSE,
  override_reason TEXT DEFAULT '',
  remarks TEXT DEFAULT '',
  decided_by TEXT NOT NULL,
  decided_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =========================================================================
-- 12. NOTIFICATION SCHEMA
-- =========================================================================
CREATE TABLE IF NOT EXISTS notification.templates (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  subject_template TEXT NOT NULL,
  body_template TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(organization_id, event_type)
);

CREATE TABLE IF NOT EXISTS notification.notifications (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  recipient_email TEXT NOT NULL,
  event_type TEXT NOT NULL,
  subject TEXT NOT NULL,
  body_preview TEXT NOT NULL,
  provider TEXT NOT NULL,
  provider_message_id TEXT,
  status TEXT NOT NULL,
  error_message TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =========================================================================
-- 13. REPORTING SCHEMA
-- =========================================================================
CREATE TABLE IF NOT EXISTS reporting.export_jobs (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  requested_by TEXT NOT NULL,
  export_type TEXT NOT NULL,
  format TEXT NOT NULL,
  interview_id TEXT,
  status TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =========================================================================
-- 14. AUDIT & SECURITY LOGS (Append-Only)
-- =========================================================================
CREATE TABLE IF NOT EXISTS audit.audit_logs (
  id TEXT PRIMARY KEY,
  organization_id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  actor_email TEXT NOT NULL,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  correlation_id TEXT NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_pg_audit_org ON audit.audit_logs(organization_id, created_at DESC);

CREATE TABLE IF NOT EXISTS audit.security_events (
  id TEXT PRIMARY KEY,
  organization_id TEXT,
  email TEXT,
  event_type TEXT NOT NULL,
  severity TEXT NOT NULL,
  ip_address TEXT,
  details_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- =========================================================================
-- 15. TRANSACTIONAL EVENT OUTBOX
-- =========================================================================
CREATE TABLE IF NOT EXISTS events.outbox (
  id TEXT PRIMARY KEY,
  event_name TEXT NOT NULL,
  organization_id TEXT NOT NULL,
  correlation_id TEXT NOT NULL,
  producer_service TEXT NOT NULL,
  payload_json JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'Published',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
