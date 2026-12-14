-- TalentGrid Row-Level Security (RLS) Tenant Isolation Policies for Supabase / PostgreSQL
-- Assumes authenticated JWT / session claims populate:
--   current_setting('app.organization_id', true)
--   current_setting('app.user_role', true)
--   current_setting('app.user_email', true)

ALTER TABLE candidate.candidates ENABLE ROW LEVEL SECURITY;
ALTER TABLE job.job_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE question_bank.questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE question_bank.question_collections ENABLE ROW LEVEL SECURITY;
ALTER TABLE interview.interviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE meeting.rooms ENABLE ROW LEVEL SECURITY;
ALTER TABLE question_delivery.published_questions ENABLE ROW LEVEL SECURITY;
ALTER TABLE question_delivery.candidate_answers ENABLE ROW LEVEL SECURITY;
ALTER TABLE assessment.question_evaluations ENABLE ROW LEVEL SECURITY;
ALTER TABLE assessment.interviewer_scorecards ENABLE ROW LEVEL SECURITY;
ALTER TABLE evaluation.selection_criteria ENABLE ROW LEVEL SECURITY;
ALTER TABLE evaluation.interview_results ENABLE ROW LEVEL SECURITY;
ALTER TABLE evaluation.hiring_decisions ENABLE ROW LEVEL SECURITY;
ALTER TABLE notification.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit.audit_logs ENABLE ROW LEVEL SECURITY;

-- Generic organization tenant isolation policy
CREATE POLICY tenant_iso_candidates ON candidate.candidates
  USING (organization_id = current_setting('app.organization_id', true));

CREATE POLICY tenant_iso_jobs ON job.job_profiles
  USING (organization_id = current_setting('app.organization_id', true));

CREATE POLICY tenant_iso_questions ON question_bank.questions
  USING (organization_id = current_setting('app.organization_id', true));

CREATE POLICY tenant_iso_collections ON question_bank.question_collections
  USING (organization_id = current_setting('app.organization_id', true));

CREATE POLICY tenant_iso_interviews ON interview.interviews
  USING (organization_id = current_setting('app.organization_id', true));

CREATE POLICY tenant_iso_rooms ON meeting.rooms
  USING (organization_id = current_setting('app.organization_id', true));

CREATE POLICY tenant_iso_published_questions ON question_delivery.published_questions
  USING (
    organization_id = current_setting('app.organization_id', true)
    AND (current_setting('app.user_role', true) <> 'CANDIDATE' OR status <> 'Withdrawn')
  );

CREATE POLICY tenant_iso_candidate_answers ON question_delivery.candidate_answers
  USING (organization_id = current_setting('app.organization_id', true));

-- Candidates cannot read interviewer evaluations or scorecards
CREATE POLICY tenant_iso_evaluations ON assessment.question_evaluations
  USING (
    organization_id = current_setting('app.organization_id', true)
    AND current_setting('app.user_role', true) <> 'CANDIDATE'
  );

CREATE POLICY tenant_iso_scorecards ON assessment.interviewer_scorecards
  USING (
    organization_id = current_setting('app.organization_id', true)
    AND current_setting('app.user_role', true) <> 'CANDIDATE'
  );

CREATE POLICY tenant_iso_criteria ON evaluation.selection_criteria
  USING (organization_id = current_setting('app.organization_id', true));

CREATE POLICY tenant_iso_results ON evaluation.interview_results
  USING (
    organization_id = current_setting('app.organization_id', true)
    AND current_setting('app.user_role', true) <> 'CANDIDATE'
  );

CREATE POLICY tenant_iso_decisions ON evaluation.hiring_decisions
  USING (
    organization_id = current_setting('app.organization_id', true)
    AND current_setting('app.user_role', true) <> 'CANDIDATE'
  );

CREATE POLICY tenant_iso_notifications ON notification.notifications
  USING (organization_id = current_setting('app.organization_id', true));

CREATE POLICY tenant_iso_audit_logs ON audit.audit_logs
  FOR SELECT
  USING (
    organization_id = current_setting('app.organization_id', true)
    AND current_setting('app.user_role', true) IN ('SUPER_ADMIN', 'ORG_ADMIN', 'AUDITOR')
  );
