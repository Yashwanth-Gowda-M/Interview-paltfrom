-- TalentGrid Idempotent Seed Data for PostgreSQL / Supabase
INSERT INTO organization.organizations (id, name, slug, industry, primary_color, default_timezone, grading_scale_json)
VALUES
  (
    'org_apex',
    'Apex Cloud Systems',
    'apex-cloud',
    'Cloud Infrastructure & DevOps',
    '#1D4ED8',
    'UTC',
    '[{"grade":"A+","minPercentage":90,"label":"Exceptional"},{"grade":"A","minPercentage":80,"label":"Strong"},{"grade":"B","minPercentage":70,"label":"Proficient"},{"grade":"C","minPercentage":60,"label":"Developing"},{"grade":"D","minPercentage":50,"label":"Below Bar"},{"grade":"F","minPercentage":0,"label":"Not Passing"}]'::jsonb
  ),
  (
    'org_meridian',
    'Meridian FinTech Labs',
    'meridian-fintech',
    'Financial Infrastructure',
    '#0F766E',
    'America/New_York',
    '[{"grade":"A+","minPercentage":90,"label":"Exceptional"},{"grade":"A","minPercentage":80,"label":"Strong"},{"grade":"B","minPercentage":70,"label":"Proficient"},{"grade":"C","minPercentage":60,"label":"Developing"},{"grade":"D","minPercentage":50,"label":"Below Bar"},{"grade":"F","minPercentage":0,"label":"Not Passing"}]'::jsonb
  )
ON CONFLICT (id) DO NOTHING;

INSERT INTO identity.users (id, email, full_name, title, is_super_admin)
VALUES
  ('usr_superadmin', 'superadmin@platform.io', 'Elena Vance', 'Platform Super Administrator', TRUE),
  ('usr_apex_admin', 'admin@apexcloud.io', 'Marcus Chen', 'VP of Engineering', FALSE),
  ('usr_apex_hr', 'hr@apexcloud.io', 'Priya Nair', 'Principal Technical Recruiter', FALSE),
  ('usr_apex_hm', 'hm@apexcloud.io', 'David Alvarez', 'Director of Platform Engineering', FALSE),
  ('usr_apex_int', 'interviewer@apexcloud.io', 'Sarah Jenkins', 'Staff SRE & Interviewer', FALSE),
  ('usr_apex_aud', 'auditor@apexcloud.io', 'Hannah Kim', 'Compliance Auditor', FALSE),
  ('usr_apex_cand', 'maya.patel@candidate.dev', 'Maya Patel', 'Senior DevOps Candidate', FALSE),
  ('usr_mer_admin', 'admin@meridianfin.io', 'Victor Sterling', 'CTO', FALSE),
  ('usr_mer_int', 'interviewer@meridianfin.io', 'Nadia Okafor', 'Principal Systems Architect', FALSE)
ON CONFLICT (id) DO NOTHING;
