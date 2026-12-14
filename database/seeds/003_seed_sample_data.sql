-- TalentGrid System RBAC Initialization for PostgreSQL / Supabase
-- Initializes only global system roles. No demo organizations, users, candidates, jobs, or questions are seeded.

INSERT INTO "authorization".roles (id, organization_id, code, name, description, is_system)
VALUES
  ('role_super_admin', NULL, 'SUPER_ADMIN', 'Super Admin', 'Global platform administrator', TRUE),
  ('role_org_admin', NULL, 'ORG_ADMIN', 'Organization Admin', 'Full tenant administration', TRUE),
  ('role_hr', NULL, 'HR_RECRUITER', 'HR / Recruiter', 'Candidate & scheduling operations', TRUE),
  ('role_hm', NULL, 'HIRING_MANAGER', 'Hiring Manager', 'Criteria & final hiring decisions', TRUE),
  ('role_interviewer', NULL, 'INTERVIEWER', 'Interviewer', 'Conducts live interviews & grading', TRUE),
  ('role_candidate', NULL, 'CANDIDATE', 'Candidate', 'Joins live interview rooms', TRUE),
  ('role_auditor', NULL, 'AUDITOR', 'Auditor', 'Read-only compliance & audit review', TRUE)
ON CONFLICT (id) DO NOTHING;
