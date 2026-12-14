import crypto from 'node:crypto';
import type { AppDatabase } from './runtime-db.ts';
import { DEFAULT_GRADING_SCALE, ROLE_PERMISSION_DEFAULTS } from '../packages/configuration/index.ts';
import {
  DifficultyLevel,
  EvaluationResultStatus,
  HiringDecisionStatus,
  InterviewStatus,
  PublishedQuestionStatus,
  QuestionStatus,
  QuestionType,
  RoleCode,
} from '../packages/shared-types/index.ts';

function qHash(title: string, domain: string, jobRole: string): string {
  return crypto
    .createHash('sha256')
    .update(`${title.trim().toLowerCase()}|${domain.trim().toLowerCase()}|${jobRole.trim().toLowerCase()}`)
    .digest('hex');
}

export async function seedEnterpriseDatabase(db: AppDatabase): Promise<void> {
  const existingOrg = await db.get<{ cnt: number }>('SELECT COUNT(*) as cnt FROM org_organizations');
  if (Number(existingOrg?.cnt ?? 0) > 0) return;

  const now = new Date().toISOString();
  const inTwoHours = new Date(Date.now() + 2 * 3600 * 1000).toISOString();
  const inThreeHours = new Date(Date.now() + 3 * 3600 * 1000).toISOString();
  const tomorrow = new Date(Date.now() + 24 * 3600 * 1000).toISOString();
  const tomorrowEnd = new Date(Date.now() + 25 * 3600 * 1000).toISOString();
  const yesterday = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const yesterdayEnd = new Date(Date.now() - 23 * 3600 * 1000).toISOString();

  // Organizations
  const insertOrgSql = `
    INSERT INTO org_organizations (id, name, slug, industry, primary_color, logo_text, timezone, is_active, data_retention_days, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `;
  await db.run(insertOrgSql, 'org_apex', 'Apex Cloud Systems', 'apex-cloud', 'Cloud Infrastructure', '#1D4ED8', 'AC', 'America/New_York', 1, 365, now, now);
  await db.run(insertOrgSql, 'org_meridian', 'Meridian FinTech', 'meridian-fintech', 'Financial Technology', '#0F766E', 'MF', 'Europe/London', 1, 730, now, now);

  // Org Settings
  const insertSettingsSql = `
    INSERT INTO org_settings (organization_id, grading_scale_json, blind_panel_evaluation, recording_enabled, otp_expiry_minutes, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `;
  await db.run(insertSettingsSql, 'org_apex', JSON.stringify(DEFAULT_GRADING_SCALE), 0, 0, 10, now);
  await db.run(insertSettingsSql, 'org_meridian', JSON.stringify(DEFAULT_GRADING_SCALE), 1, 0, 10, now);

  // Departments
  const insertDeptSql = `
    INSERT INTO org_departments (id, organization_id, name, code, head_user_id, created_at)
    VALUES (?, ?, ?, ?, ?, ?)
  `;
  await db.run(insertDeptSql, 'dept_platform', 'org_apex', 'Platform & SRE Engineering', 'PLAT', 'usr_hm_apex', now);
  await db.run(insertDeptSql, 'dept_product', 'org_apex', 'Core Product Engineering', 'PROD', 'usr_hm_apex', now);
  await db.run(insertDeptSql, 'dept_people', 'org_apex', 'People & Talent Acquisition', 'TA', 'usr_hr_apex', now);
  await db.run(insertDeptSql, 'dept_sec', 'org_meridian', 'Payments Security & Risk', 'SEC', 'usr_admin_meridian', now);

  // Permissions & Roles
  const allPerms = Array.from(new Set(Object.values(ROLE_PERMISSION_DEFAULTS).flat()));
  const insertPermSql = `INSERT OR IGNORE INTO authz_permissions (code, category, description) VALUES (?, ?, ?)`;
  for (const p of allPerms) {
    await db.run(insertPermSql, p, p.split(':')[0], `Permission to ${p.replace(':', ' ')}`);
  }

  const insertRoleSql = `
    INSERT OR IGNORE INTO authz_roles (id, organization_id, code, name, description, is_system, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `;
  const insertRolePermSql = `INSERT OR IGNORE INTO authz_role_permissions (role_id, permission_code) VALUES (?, ?)`;

  const roleDefs: Array<{ id: string; code: RoleCode; name: string; desc: string }> = [
    { id: 'role_super_admin', code: RoleCode.SUPER_ADMIN, name: 'Super Admin', desc: 'Global platform administrator' },
    { id: 'role_org_admin', code: RoleCode.ORG_ADMIN, name: 'Organization Admin', desc: 'Full tenant administration' },
    { id: 'role_hr', code: RoleCode.HR_RECRUITER, name: 'HR / Recruiter', desc: 'Candidate & scheduling operations' },
    { id: 'role_hm', code: RoleCode.HIRING_MANAGER, name: 'Hiring Manager', desc: 'Criteria & final hiring decisions' },
    { id: 'role_interviewer', code: RoleCode.INTERVIEWER, name: 'Interviewer', desc: 'Conducts live interviews & grading' },
    { id: 'role_candidate', code: RoleCode.CANDIDATE, name: 'Candidate', desc: 'Joins live interview rooms' },
    { id: 'role_auditor', code: RoleCode.AUDITOR, name: 'Auditor', desc: 'Read-only compliance & audit review' },
  ];
  for (const r of roleDefs) {
    await db.run(insertRoleSql, r.id, null, r.code, r.name, r.desc, 1, now);
    for (const perm of ROLE_PERMISSION_DEFAULTS[r.code]) {
      await db.run(insertRolePermSql, r.id, perm);
    }
  }

  // Users
  const insertUserSql = `
    INSERT INTO identity_users (id, email, full_name, title, timezone, is_active, is_super_admin, last_login_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `;
  const insertMemberSql = `
    INSERT INTO org_memberships (id, organization_id, user_id, department_id, role_code, is_active, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `;

  const usersSeed = [
    { id: 'usr_super', email: 'superadmin@talentgrid.io', name: 'Elena Vance', title: 'Platform Principal', tz: 'UTC', sa: 1, org: 'org_apex', dept: 'dept_platform', role: RoleCode.SUPER_ADMIN },
    { id: 'usr_admin_apex', email: 'admin@apexcloud.io', name: 'Marcus Thorne', title: 'VP Engineering Ops', tz: 'America/New_York', sa: 0, org: 'org_apex', dept: 'dept_platform', role: RoleCode.ORG_ADMIN },
    { id: 'usr_hr_apex', email: 'hr@apexcloud.io', name: 'Priya Nair', title: 'Lead Technical Recruiter', tz: 'America/New_York', sa: 0, org: 'org_apex', dept: 'dept_people', role: RoleCode.HR_RECRUITER },
    { id: 'usr_hm_apex', email: 'hm@apexcloud.io', name: 'David Chen', title: 'Director of Cloud Platform', tz: 'America/New_York', sa: 0, org: 'org_apex', dept: 'dept_platform', role: RoleCode.HIRING_MANAGER },
    { id: 'usr_int_apex', email: 'interviewer@apexcloud.io', name: 'Sarah Jenkins', title: 'Staff Kubernetes Engineer', tz: 'America/New_York', sa: 0, org: 'org_apex', dept: 'dept_platform', role: RoleCode.INTERVIEWER },
    { id: 'usr_int2_apex', email: 'panel2@apexcloud.io', name: 'Arjun Mehta', title: 'Principal SRE Architect', tz: 'America/New_York', sa: 0, org: 'org_apex', dept: 'dept_platform', role: RoleCode.INTERVIEWER },
    { id: 'usr_cand_apex', email: 'maya.lin@example.com', name: 'Maya Lin', title: 'Senior DevOps Candidate', tz: 'America/Los_Angeles', sa: 0, org: 'org_apex', dept: null, role: RoleCode.CANDIDATE },
    { id: 'usr_auditor_apex', email: 'auditor@apexcloud.io', name: 'Clara Richter', title: 'Compliance & Security Auditor', tz: 'UTC', sa: 0, org: 'org_apex', dept: 'dept_people', role: RoleCode.AUDITOR },
    { id: 'usr_admin_meridian', email: 'admin@meridianfintech.io', name: 'Julian Hayes', title: 'CISO & Head of Hiring', tz: 'Europe/London', sa: 0, org: 'org_meridian', dept: 'dept_sec', role: RoleCode.ORG_ADMIN },
  ];

  for (const u of usersSeed) {
    await db.run(insertUserSql, u.id, u.email, u.name, u.title, u.tz, 1, u.sa, now, now, now);
    await db.run(insertMemberSql, `mem_${u.id}`, u.org, u.id, u.dept, u.role, 1, now);
  }
  // Multi-org membership demonstration: Sarah Jenkins also advises Meridian FinTech as an Interviewer
  await db.run(insertMemberSql, 'mem_sarah_meridian', 'org_meridian', 'usr_int_apex', 'dept_sec', RoleCode.INTERVIEWER, 1, now);

  // Selection Criteria (Exact DevOps example from specification §18!)
  const devopsModuleRules = [
    { moduleName: 'Linux', weightage: 10, minimumScore: 50, mandatory: false },
    { moduleName: 'Docker', weightage: 15, minimumScore: 60, mandatory: false },
    { moduleName: 'Kubernetes', weightage: 25, minimumScore: 70, mandatory: true },
    { moduleName: 'Terraform', weightage: 15, minimumScore: 60, mandatory: false },
    { moduleName: 'AWS', weightage: 20, minimumScore: 60, mandatory: false },
    { moduleName: 'CI/CD', weightage: 10, minimumScore: 50, mandatory: false },
    { moduleName: 'Communication', weightage: 5, minimumScore: 50, mandatory: false },
  ];
  const devopsAdditionalRules = [
    {
      id: 'rule_min_overall',
      ruleType: 'MIN_OVERALL_SCORE',
      label: 'Weighted Overall Passing Score >= 75%',
      operator: '>=',
      requiredValue: 75,
      logicalGroup: 'AND',
    },
    {
      id: 'rule_k8s_mandatory',
      ruleType: 'MIN_MODULE_SCORE',
      label: 'Mandatory Kubernetes Module Score >= 70%',
      target: 'Kubernetes',
      operator: '>=',
      requiredValue: 70,
      logicalGroup: 'AND',
    },
    {
      id: 'rule_min_eval_q',
      ruleType: 'MIN_EVALUATED_QUESTIONS',
      label: 'Minimum Evaluated Questions >= 4',
      operator: '>=',
      requiredValue: 4,
      logicalGroup: 'AND',
      isMandatoryCoverage: true,
    },
    {
      id: 'rule_max_crit_fail',
      ruleType: 'MAX_FAILED_CRITICAL_QUESTIONS',
      label: 'Maximum Failed Critical Questions <= 0',
      operator: '<=',
      requiredValue: 0,
      logicalGroup: 'AND',
    },
    {
      id: 'rule_comm_min',
      ruleType: 'MIN_COMMUNICATION_SCORE',
      label: 'Communication Dimension >= 50%',
      operator: '>=',
      requiredValue: 50,
      logicalGroup: 'AND',
    },
  ];

  await db.run(
    `INSERT INTO eval_selection_criteria (
      id, organization_id, name, job_role, overall_passing_score, minimum_evaluated_questions,
      minimum_assessment_coverage_pct, max_failed_critical_questions, skipped_denominator_policy,
      current_version, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    'crit_devops_sr',
    'org_apex',
    'Senior DevOps Engineer Bar v1',
    'DevOps Engineer',
    75,
    4,
    60,
    0,
    'exclude_withdrawn_only',
    1,
    'usr_hm_apex',
    now,
    now,
  );

  await db.run(
    `INSERT INTO eval_selection_rules (id, criteria_id, version, module_rules_json, additional_rules_json)
     VALUES (?, ?, ?, ?, ?)`,
    'rul_devops_v1',
    'crit_devops_sr',
    1,
    JSON.stringify(devopsModuleRules),
    JSON.stringify(devopsAdditionalRules),
  );

  await db.run(
    `INSERT INTO eval_criteria_versions (id, criteria_id, version, snapshot_json, created_by, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    'cver_devops_v1',
    'crit_devops_sr',
    1,
    JSON.stringify({ overallPassingScore: 75, moduleRules: devopsModuleRules, additionalRules: devopsAdditionalRules }),
    'usr_hm_apex',
    now,
  );

  // Second criteria for Backend Engineer
  const beModuleRules = [
    { moduleName: 'Distributed Systems', weightage: 35, minimumScore: 70, mandatory: true },
    { moduleName: 'Databases', weightage: 25, minimumScore: 65, mandatory: true },
    { moduleName: 'API Design', weightage: 25, minimumScore: 60, mandatory: false },
    { moduleName: 'Communication', weightage: 15, minimumScore: 55, mandatory: false },
  ];
  await db.run(
    `INSERT INTO eval_selection_criteria (
      id, organization_id, name, job_role, overall_passing_score, minimum_evaluated_questions,
      minimum_assessment_coverage_pct, max_failed_critical_questions, skipped_denominator_policy,
      current_version, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    'crit_be_sr',
    'org_apex',
    'Staff Backend Engineer Bar',
    'Backend Engineer',
    72,
    3,
    60,
    0,
    'exclude_withdrawn_only',
    1,
    'usr_hm_apex',
    now,
    now,
  );
  await db.run(
    `INSERT INTO eval_selection_rules (id, criteria_id, version, module_rules_json, additional_rules_json)
     VALUES (?, ?, ?, ?, ?)`,
    'rul_be_v1',
    'crit_be_sr',
    1,
    JSON.stringify(beModuleRules),
    JSON.stringify([
      { id: 'be_overall', ruleType: 'MIN_OVERALL_SCORE', label: 'Overall >= 72%', operator: '>=', requiredValue: 72, logicalGroup: 'AND' },
      { id: 'be_min_q', ruleType: 'MIN_EVALUATED_QUESTIONS', label: 'Evaluated Questions >= 3', operator: '>=', requiredValue: 3, logicalGroup: 'AND', isMandatoryCoverage: true },
    ]),
  );

  // Job Profiles
  const insertJobSql = `
    INSERT INTO job_profiles (
      id, organization_id, job_code, title, department_id, description, required_experience_years,
      mandatory_skills_json, optional_skills_json, required_technologies_json, interview_rounds_json,
      overall_passing_score, selection_criteria_id, is_template, status, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `;
  await db.run(
    insertJobSql,
    'job_devops_sr',
    'org_apex',
    'JOB-PLAT-104',
    'Senior DevOps Engineer',
    'dept_platform',
    'Own multi-region Kubernetes clusters, Terraform infrastructure-as-code, CI/CD reliability, and Linux/AWS observability.',
    5,
    JSON.stringify(['Kubernetes', 'Terraform', 'Linux', 'AWS']),
    JSON.stringify(['eBPF', 'ArgoCD', 'Prometheus']),
    JSON.stringify(['Kubernetes 1.30', 'Terraform 1.8', 'AWS EKS', 'Docker']),
    JSON.stringify([
      { name: 'Screening', durationMinutes: 30, passingScore: 65, weightage: 15, mandatory: true },
      { name: 'Technical Round 1', durationMinutes: 60, passingScore: 75, weightage: 50, mandatory: true },
      { name: 'Practical & System Design', durationMinutes: 60, passingScore: 75, weightage: 35, mandatory: true },
    ]),
    75,
    'crit_devops_sr',
    0,
    'Open',
    'usr_hr_apex',
    now,
    now,
  );
  await db.run(
    insertJobSql,
    'job_be_staff',
    'org_apex',
    'JOB-PROD-208',
    'Staff Backend Engineer',
    'dept_product',
    'Architect high-throughput distributed APIs, PostgreSQL multi-tenant data stores, and event-driven pipelines.',
    7,
    JSON.stringify(['Distributed Systems', 'PostgreSQL', 'TypeScript', 'Node.js']),
    JSON.stringify(['Go', 'gRPC', 'OpenTelemetry']),
    JSON.stringify(['Node.js 22', 'PostgreSQL 16', 'Kafka']),
    JSON.stringify([
      { name: 'Technical Round 1', durationMinutes: 60, passingScore: 72, weightage: 60, mandatory: true },
      { name: 'Managerial & Architecture', durationMinutes: 45, passingScore: 70, weightage: 40, mandatory: true },
    ]),
    72,
    'crit_be_sr',
    0,
    'Open',
    'usr_hr_apex',
    now,
    now,
  );
  await db.run(
    insertJobSql,
    'job_meridian_sec',
    'org_meridian',
    'MER-SEC-01',
    'Principal Cloud Security Architect',
    'dept_sec',
    'Lead zero-trust infrastructure security across Meridian FinTech payment gateways.',
    8,
    JSON.stringify(['IAM', 'TLS/PKI', 'Kubernetes Security']),
    JSON.stringify(['SOC2', 'PCI-DSS']),
    JSON.stringify(['AWS KMS', 'OPA Gatekeeper']),
    JSON.stringify([{ name: 'Security Deep Dive', durationMinutes: 60, passingScore: 80, weightage: 100, mandatory: true }]),
    80,
    null,
    0,
    'Open',
    'usr_admin_meridian',
    now,
    now,
  );

  // Candidates
  const insertCandSql = `
    INSERT INTO cand_candidates (
      id, organization_id, candidate_code, full_name, email, phone, current_designation,
      total_experience_years, relevant_experience_years, applied_job_id, skills_json,
      resume_summary, recruiter_remarks, interview_status, final_hiring_status, retention_days, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `;
  await db.run(
    insertCandSql,
    'cand_maya',
    'org_apex',
    'CAN-2026-014',
    'Maya Lin',
    'maya.lin@example.com',
    '+1-415-555-0192',
    'Senior Site Reliability Engineer',
    6.5,
    5.5,
    'job_devops_sr',
    JSON.stringify(['Kubernetes', 'Terraform', 'AWS', 'Linux', 'Docker', 'GitHub Actions']),
    '6.5 years operating multi-region EKS clusters (200+ nodes), automated Terraform modules, Cilium CNI troubleshooting, and zero-downtime blue/green pipelines.',
    'Strong platform background; cleared initial HR screening with 92% match.',
    InterviewStatus.IN_PROGRESS,
    HiringDecisionStatus.DECISION_PENDING,
    365,
    now,
    now,
  );
  await db.run(
    insertCandSql,
    'cand_rohan',
    'org_apex',
    'CAN-2026-015',
    'Rohan Kulkarni',
    'rohan.k@example.com',
    '+1-206-555-0144',
    'Platform Engineer II',
    5.0,
    4.5,
    'job_devops_sr',
    JSON.stringify(['Kubernetes', 'Docker', 'Linux', 'Terraform', 'AWS', 'Jenkins']),
    '5 years in AWS ECS/EKS, Terraform state refactoring, Linux kernel tuning, and incident command.',
    'Completed Technical Round 1 yesterday. Awaiting Hiring Manager final sign-off.',
    InterviewStatus.DECISION_PENDING,
    HiringDecisionStatus.DECISION_PENDING,
    365,
    yesterday,
    now,
  );
  await db.run(
    insertCandSql,
    'cand_elena_r',
    'org_apex',
    'CAN-2026-016',
    'Sophia Alvarez',
    'sophia.alvarez@example.com',
    '+1-650-555-0181',
    'Senior Distributed Systems Engineer',
    8.0,
    7.0,
    'job_be_staff',
    JSON.stringify(['PostgreSQL', 'Distributed Systems', 'Node.js', 'TypeScript', 'Redis']),
    'Led multi-tenant event outbox migration processing 40k events/sec with strict idempotency guarantees.',
    'Scheduled for tomorrow Technical Round 1.',
    InterviewStatus.SCHEDULED,
    HiringDecisionStatus.DECISION_PENDING,
    365,
    now,
    now,
  );
  await db.run(
    insertCandSql,
    'cand_meridian_1',
    'org_meridian',
    'MER-CAN-009',
    'Liam OConnor',
    'liam.oconnor@example.com',
    '+44-20-7946-0199',
    'Security Infrastructure Lead',
    9.0,
    8.0,
    'job_meridian_sec',
    JSON.stringify(['IAM', 'KMS', 'Kubernetes Security']),
    'PCI-DSS Level 1 security architecture lead across European clearing rails.',
    'Tenant-isolated candidate record for Meridian FinTech.',
    InterviewStatus.SCHEDULED,
    HiringDecisionStatus.DECISION_PENDING,
    730,
    now,
    now,
  );

  // Question Bank Taxonomy & Rich Questions (20 comprehensive multi-domain questions)
  const questionsSeed = [
    {
      id: 'q_k8s_cni_1',
      code: 'QB-K8S-001',
      title: 'Diagnose Cross-Node Pod DNS & CNI Packet Drops',
      desc: 'Pods on Node A cannot reach ClusterIP services backed by pods on Node B, while pods on the same node communicate normally. CoreDNS logs show intermittent i/o timeouts. Walk through your systematic debugging steps across CNI, kube-proxy/IPVS, conntrack, and MTU.',
      domain: 'Information Technology',
      role: 'DevOps Engineer',
      module: 'Kubernetes',
      topic: 'Networking',
      subtopic: 'CNI',
      tech: 'Kubernetes / Cilium',
      ver: '1.30',
      diff: DifficultyLevel.ADVANCED,
      exp: 'Senior',
      type: QuestionType.TROUBLESHOOTING,
      ans: '1) Verify CNI agent DaemonSet pods and VXLAN/Geneve encapsulation interface health. 2) Test pod-to-pod direct IP vs ClusterIP to isolate kube-proxy/eBPF service translation from underlay routing. 3) Inspect MTU mismatch on tunnel interfaces (e.g., 1500 vs 1450) causing fragmented packet drops. 4) Check conntrack table exhaustion (nf_conntrack_count vs max) and UDP 8472/4789 security group rules between nodes.',
      alt: ['Check iptables/IPVS rules with ipvsadm -ln and tcpdump on cni0 / eth0'],
      rubric: '3 pts: Isolates Pod IP vs Service IP. 3 pts: Checks CNI tunnel/MTU & firewall ports. 2 pts: Inspects kube-proxy/eBPF & conntrack. 2 pts: Structured blast-radius communication.',
      marks: 10,
      dur: 420,
      prio: 'Critical',
      tags: ['kubernetes', 'cni', 'networking', 'troubleshooting'],
      mand: 1,
      crit: 1,
      snippet: '# Diagnostic commands candidate may reference\nkubectl get pods -n kube-system -o wide\nsysctl net.netfilter.nf_conntrack_count',
      lang: 'shell',
    },
    {
      id: 'q_k8s_yaml_2',
      code: 'QB-K8S-002',
      title: 'Author Zero-Downtime Rolling Deployment & PDB Manifest',
      desc: 'Write a Kubernetes Deployment and PodDisruptionBudget YAML for a payment-api service running 4 replicas that guarantees at least 3 pods remain available during voluntary node drains and performs graceful SIGTERM draining over 30 seconds.',
      domain: 'Information Technology',
      role: 'DevOps Engineer',
      module: 'Kubernetes',
      topic: 'Workloads & Availability',
      subtopic: 'PodDisruptionBudget',
      tech: 'Kubernetes',
      ver: '1.30',
      diff: DifficultyLevel.INTERMEDIATE,
      exp: 'Mid-Senior',
      type: QuestionType.PRACTICAL,
      ans: 'Deployment with replicas: 4, strategy.rollingUpdate maxUnavailable: 0, maxSurge: 1, terminationGracePeriodSeconds: 45, preStop sleep hook, readinessProbe, and a PodDisruptionBudget with minAvailable: 3 matching app: payment-api.',
      alt: ['maxUnavailable: 1 on PDB achieves equivalent 3 available pods for 4 replicas'],
      rubric: '4 pts: Valid Deployment + readinessProbe + rollingUpdate bounds. 3 pts: Graceful terminationGracePeriodSeconds + preStop. 3 pts: Accurate PodDisruptionBudget selector.',
      marks: 10,
      dur: 480,
      prio: 'High',
      tags: ['kubernetes', 'yaml', 'pdb', 'zero-downtime'],
      mand: 1,
      crit: 0,
      snippet: 'apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: payment-api\nspec:\n  replicas: 4\n  # Complete strategy, lifecycle, and PDB below\n',
      lang: 'yaml',
    },
    {
      id: 'q_linux_proc_1',
      code: 'QB-LNX-001',
      title: 'Investigate High Load Average with Low CPU Utilization',
      desc: 'A production database host reports a 1-minute load average of 48 on an 8-vCPU machine, yet top shows 85% idle CPU. Explain what Linux kernel states contribute to load average and how you pinpoint the bottleneck.',
      domain: 'Information Technology',
      role: 'DevOps Engineer',
      module: 'Linux',
      topic: 'Performance & Kernel',
      subtopic: 'Process Scheduling & I/O',
      tech: 'Linux Kernel',
      ver: '6.x',
      diff: DifficultyLevel.INTERMEDIATE,
      exp: 'Mid-Senior',
      type: QuestionType.TROUBLESHOOTING,
      ans: 'Linux load average includes both runnable (R) and uninterruptible sleep (D) tasks. High load with high CPU idle indicates processes blocked on disk I/O or NFS/kernel locks. Verify with vmstat (b column, wa%), iostat -xz 1, ps -eo state,pid,comm | grep ^D, and pidstat -d.',
      alt: ['Check /proc/pressure/io (PSI) and blktrace/iotop for offending PIDs'],
      rubric: '4 pts: Identifies D-state (uninterruptible I/O sleep) in Linux load calculation. 4 pts: Uses iostat/vmstat/pidstat/PSI. 2 pts: Mitigation path.',
      marks: 10,
      dur: 300,
      prio: 'High',
      tags: ['linux', 'iowait', 'load-average', 'kernel'],
      mand: 0,
      crit: 0,
      snippet: '',
      lang: 'shell',
    },
    {
      id: 'q_docker_layer_1',
      code: 'QB-DOC-001',
      title: 'Optimize Multi-Stage Dockerfile for Security and Cache Efficiency',
      desc: 'Review a naive 1.2GB Node.js Dockerfile running as root and rewrite it using multi-stage builds, non-root distroless/alpine runtime, deterministic lockfile install, and minimal attack surface.',
      domain: 'Information Technology',
      role: 'DevOps Engineer',
      module: 'Docker',
      topic: 'Container Images',
      subtopic: 'Multi-Stage Builds',
      tech: 'Docker',
      ver: '26.x',
      diff: DifficultyLevel.INTERMEDIATE,
      exp: 'Mid-Senior',
      type: QuestionType.PRACTICAL,
      ans: 'Copy package.json and lockfile first for layer caching, run npm ci in builder stage, copy compiled artifacts and production deps into non-root runtime stage (USER nonroot/node), exclude devDependencies and .env via .dockerignore.',
      alt: ['Use BuildKit --mount=type=cache and distroless nodejs22-debian12:nonroot'],
      rubric: '3 pts: Dependency layer cache ordering. 4 pts: Multi-stage artifact isolation. 3 pts: Non-root user & minimal runtime.',
      marks: 10,
      dur: 360,
      prio: 'High',
      tags: ['docker', 'dockerfile', 'security', 'containers'],
      mand: 0,
      crit: 0,
      snippet: 'FROM node:22\nWORKDIR /app\nCOPY . .\nRUN npm install && npm run build\nCMD ["node", "dist/server.js"]\n',
      lang: 'dockerfile',
    },
    {
      id: 'q_tf_state_1',
      code: 'QB-TF-001',
      title: 'Terraform Remote State Locking & Drift Recovery',
      desc: 'Two CI pipelines triggered concurrently on the same Terraform workspace, leaving an orphaned state lock and partial AWS VPC resource drift. How do you safely recover without corrupting production state?',
      domain: 'Information Technology',
      role: 'DevOps Engineer',
      module: 'Terraform',
      topic: 'State Management',
      subtopic: 'Locking & Drift',
      tech: 'Terraform',
      ver: '1.8',
      diff: DifficultyLevel.ADVANCED,
      exp: 'Senior',
      type: QuestionType.SCENARIO_BASED,
      ans: 'Confirm no active apply process is running in CI, verify lock ID in DynamoDB/S3 lockfile, run terraform force-unlock <LOCK_ID>, inspect partial resources with terraform plan / state list, import orphaned resources via terraform import blocks instead of editing state JSON manually, and enforce CI concurrency groups.',
      alt: ['Use S3 native lockfile (use_lockfile = true in TF 1.10+) or DynamoDB state locking'],
      rubric: '4 pts: Verifies active runs before force-unlock. 4 pts: Uses import blocks / plan rather than manual state surgery. 2 pts: Prevents recurrence via CI concurrency control.',
      marks: 10,
      dur: 360,
      prio: 'High',
      tags: ['terraform', 'iac', 'state', 'drift'],
      mand: 0,
      crit: 1,
      snippet: 'terraform {\n  backend "s3" {\n    bucket         = "prod-tf-state"\n    key            = "network/terraform.tfstate"\n    region         = "us-east-1"\n    dynamodb_table = "tf-locks"\n    encrypt        = true\n  }\n}',
      lang: 'hcl',
    },
    {
      id: 'q_aws_iam_1',
      code: 'QB-AWS-001',
      title: 'Design Least-Privilege Cross-Account EKS IRSA Architecture',
      desc: 'Workloads in an EKS cluster in Account A must read encrypted S3 objects in Account B without long-lived IAM keys. Detail the OIDC, IAM trust policy, resource policy, and KMS key policy required.',
      domain: 'Information Technology',
      role: 'DevOps Engineer',
      module: 'AWS',
      topic: 'Identity & Security',
      subtopic: 'IRSA & KMS',
      tech: 'AWS IAM / EKS',
      ver: '2026',
      diff: DifficultyLevel.ADVANCED,
      exp: 'Senior',
      type: QuestionType.ARCHITECTURE_DESIGN,
      ans: 'Configure EKS OIDC provider, bind Kubernetes ServiceAccount annotation eks.amazonaws.com/role-arn to Role A, allow Role A sts:AssumeRole on Role B (or direct cross-account S3 bucket policy + KMS key policy granting kms:Decrypt to Role A with explicit Condition on bucket prefix and source VPC/principal).',
      alt: ['Use EKS Pod Identity Agent with cross-account role chaining'],
      rubric: '4 pts: OIDC / ServiceAccount binding without static keys. 3 pts: Cross-account IAM + S3 policy alignment. 3 pts: KMS key policy & Condition keys.',
      marks: 10,
      dur: 420,
      prio: 'High',
      tags: ['aws', 'iam', 'eks', 'kms', 'security'],
      mand: 0,
      crit: 0,
      snippet: '',
      lang: 'json',
    },
    {
      id: 'q_cicd_canary_1',
      code: 'QB-CICD-001',
      title: 'Automated Canary Rollback Pipeline Design',
      desc: 'Design a GitHub Actions + Argo Rollouts canary deployment pipeline that shifts 10% -> 50% -> 100% traffic and automatically aborts if HTTP 5xx rate exceeds 1% or p99 latency exceeds 400ms.',
      domain: 'Information Technology',
      role: 'DevOps Engineer',
      module: 'CI/CD',
      topic: 'Progressive Delivery',
      subtopic: 'Canary & Rollback',
      tech: 'GitHub Actions / Argo',
      ver: '2.x',
      diff: DifficultyLevel.INTERMEDIATE,
      exp: 'Mid-Senior',
      type: QuestionType.SYSTEM_DESIGN,
      ans: 'Build immutable signed image in GitHub Actions (OIDC auth, SBOM/Trivy scan), update GitOps manifest, Argo Rollouts AnalysisTemplate queries Prometheus metrics during pause steps and auto-aborts on threshold breach.',
      alt: ['Flagger with Envoy/NGINX ingress weighted traffic splitting'],
      rubric: '4 pts: Supply-chain security & immutable tags. 4 pts: Metric-driven AnalysisTemplate thresholds. 2 pts: Automated abort & alert loop.',
      marks: 10,
      dur: 360,
      prio: 'Medium',
      tags: ['cicd', 'canary', 'gitops', 'github-actions'],
      mand: 0,
      crit: 0,
      snippet: '',
      lang: 'yaml',
    },
    {
      id: 'q_comm_postmortem_1',
      code: 'QB-COM-001',
      title: 'Blameless Incident Communication & Executive Escalation',
      desc: 'Describe a severe production outage you led or resolved. How did you balance rapid technical triage with clear stakeholder updates, and what systemic guardrails resulted from the postmortem?',
      domain: 'Information Technology',
      role: 'DevOps Engineer',
      module: 'Communication',
      topic: 'Incident Management',
      subtopic: 'Stakeholder Alignment',
      tech: 'Operations',
      ver: 'N/A',
      diff: DifficultyLevel.INTERMEDIATE,
      exp: 'Mid-Senior',
      type: QuestionType.BEHAVIORAL,
      ans: 'Candidate demonstrates clear Incident Commander separation from technical troubleshooting, structured cadence (15-min updates with impact, mitigation ETA, next update), blameless root-cause analysis, and concrete preventive engineering action items.',
      alt: [],
      rubric: '4 pts: Clear ownership & structured comms. 3 pts: Blameless culture. 3 pts: Concrete automated follow-up guardrails.',
      marks: 10,
      dur: 300,
      prio: 'Medium',
      tags: ['communication', 'behavioral', 'incident-response'],
      mand: 0,
      crit: 0,
      snippet: '',
      lang: 'plaintext',
    },
    {
      id: 'q_be_outbox_1',
      code: 'QB-BE-001',
      title: 'Transactional Outbox & Idempotent Event Consumer',
      desc: 'Explain why publishing a domain event to a message broker right after committing a PostgreSQL transaction can cause dual-write inconsistency, and implement the transactional outbox query pattern.',
      domain: 'Information Technology',
      role: 'Backend Engineer',
      module: 'Distributed Systems',
      topic: 'Consistency Patterns',
      subtopic: 'Transactional Outbox',
      tech: 'PostgreSQL / Node.js',
      ver: '16',
      diff: DifficultyLevel.ADVANCED,
      exp: 'Staff',
      type: QuestionType.CONCEPTUAL,
      ans: 'If DB commit succeeds and broker publish fails (or vice versa), state diverges. Fix: insert domain mutation and outbox_events row in the SAME ACID DB transaction, relay asynchronously via polling/CDC, and deduplicate on consumer via processed_events unique event_id.',
      alt: ['Debezium CDC tailing WAL on outbox table'],
      rubric: '4 pts: Explains dual-write failure modes accurately. 4 pts: Atomic DB transaction + relay worker. 2 pts: Consumer idempotency key deduplication.',
      marks: 10,
      dur: 360,
      prio: 'Critical',
      tags: ['distributed-systems', 'outbox', 'idempotency'],
      mand: 1,
      crit: 1,
      snippet: 'BEGIN;\nINSERT INTO orders (id, total_cents) VALUES ($1, $2);\nINSERT INTO outbox_events (id, event_name, payload) VALUES ($3, \'order.created\', $4);\nCOMMIT;',
      lang: 'sql',
    },
    {
      id: 'q_be_pg_index_1',
      code: 'QB-BE-002',
      title: 'PostgreSQL Multi-Tenant Composite Indexing & RLS',
      desc: 'Write a SQL migration adding a composite B-tree index and Row-Level Security tenant isolation policy for a multi-tenant questions table holding 500,000+ rows across 1,000 organizations.',
      domain: 'Information Technology',
      role: 'Backend Engineer',
      module: 'Databases',
      topic: 'PostgreSQL Performance',
      subtopic: 'Indexing & RLS',
      tech: 'PostgreSQL',
      ver: '16',
      diff: DifficultyLevel.ADVANCED,
      exp: 'Senior',
      type: QuestionType.CODING,
      ans: 'Leading column in composite index should be organization_id (equality predicate) followed by filter columns (module, difficulty) or GIN index for full-text search, plus ENABLE ROW LEVEL SECURITY and POLICY checking current_setting(\'app.organization_id\', true).',
      alt: ['Partial index WHERE deleted_at IS NULL'],
      rubric: '4 pts: Correct composite index column order (tenant ID first). 3 pts: GIN/partial index awareness. 3 pts: Sound RLS policy.',
      marks: 10,
      dur: 420,
      prio: 'High',
      tags: ['postgresql', 'rls', 'indexing', 'multi-tenant'],
      mand: 1,
      crit: 0,
      snippet: '-- Add composite index and RLS policy for qb_questions\nCREATE INDEX CONCURRENTLY idx_questions_tenant_filter ON ...',
      lang: 'sql',
    },
    {
      id: 'q_be_rate_limit_1',
      code: 'QB-BE-003',
      title: 'Implement Token Bucket Rate Limiter in TypeScript',
      desc: 'Implement a thread-safe/deterministic sliding-window or token-bucket rate limiter function in TypeScript supporting burst capacity and refill rate per tenant.',
      domain: 'Information Technology',
      role: 'Backend Engineer',
      module: 'API Design',
      topic: 'Resilience',
      subtopic: 'Rate Limiting',
      tech: 'TypeScript',
      ver: '5.x',
      diff: DifficultyLevel.INTERMEDIATE,
      exp: 'Mid-Senior',
      type: QuestionType.CODING,
      ans: 'Track tokens and lastRefillMs per key, compute elapsed * refillRate capped at capacity, consume 1 token if >= 1 else return retryAfterMs.',
      alt: ['Sliding window log or Redis Lua atomic script in multi-node clusters'],
      rubric: '5 pts: Accurate refill math and cap. 3 pts: Clean edge-case handling & Retry-After. 2 pts: Distributed considerations.',
      marks: 10,
      dur: 480,
      prio: 'Medium',
      tags: ['typescript', 'rate-limiting', 'api-gateway'],
      mand: 0,
      crit: 0,
      snippet: 'export function allowRequest(tenantId: string, nowMs: number): { allowed: boolean; remaining: number } {\n  // Implement token bucket\n  return { allowed: true, remaining: 0 };\n}',
      lang: 'javascript',
    },
    {
      id: 'q_k8s_hpa_def',
      code: 'QB-K8S-003',
      title: 'Explain Kubernetes Liveness vs Readiness vs Startup Probes',
      desc: 'Define the behavioral difference between liveness, readiness, and startup probes in Kubernetes and the outage risk of misconfiguring a liveness probe to depend on an external database.',
      domain: 'Information Technology',
      role: 'DevOps Engineer',
      module: 'Kubernetes',
      topic: 'Workloads & Availability',
      subtopic: 'Health Probes',
      tech: 'Kubernetes',
      ver: '1.30',
      diff: DifficultyLevel.BEGINNER,
      exp: 'Junior-Mid',
      type: QuestionType.DEFINITION,
      ans: 'Readiness removes pod from Service endpoints when unready; Liveness restarts the container on deadlock; Startup delays liveness/readiness for slow-booting apps. Pointing liveness at a downstream DB causes cascading restart storms across the fleet when the DB blips.',
      alt: [],
      rubric: '4 pts: Distinguishes all three probes. 6 pts: Explains cascading failure if liveness checks external dependencies.',
      marks: 10,
      dur: 240,
      prio: 'Medium',
      tags: ['kubernetes', 'probes', 'reliability'],
      mand: 0,
      crit: 0,
      snippet: '',
      lang: 'plaintext',
    },
    {
      id: 'q_crit_zero_trust',
      code: 'QB-SEC-001',
      title: 'Critical Thinking: Tenant Isolation Breach Prevention',
      desc: 'A developer passes organizationId in the HTTP request body from the frontend to fetch candidate resumes. Identify every vulnerability in this pattern and propose defense-in-depth enforcement.',
      domain: 'Information Technology',
      role: 'Backend Engineer',
      module: 'API Design',
      topic: 'Security',
      subtopic: 'Tenant Isolation',
      tech: 'REST API / PostgreSQL',
      ver: 'N/A',
      diff: DifficultyLevel.EXPERT,
      exp: 'Staff',
      type: QuestionType.CRITICAL_THINKING,
      ans: 'Broken Object Level Authorization (BOLA) / IDOR: client-supplied organizationId can be tampered with. Derive organizationId strictly from server-verified session/membership, enforce RBAC permission check at gateway & service layer, parameterize SQL with WHERE organization_id = ?, and enforce DB RLS.',
      alt: [],
      rubric: '4 pts: Identifies IDOR/BOLA. 4 pts: Server-derived tenant context + DB-level isolation. 2 pts: Audit logging on unauthorized access.',
      marks: 10,
      dur: 300,
      prio: 'Critical',
      tags: ['security', 'multi-tenancy', 'rbac'],
      mand: 1,
      crit: 1,
      snippet: '',
      lang: 'plaintext',
    },
  ];

  const insertQSql = `
    INSERT INTO qb_questions (
      id, organization_id, question_code, title, description, domain, job_role, module, topic, subtopic,
      technology, technology_version, difficulty, experience_level, question_type, expected_answer,
      alternative_answers_json, evaluation_rubric, max_marks, weightage, expected_duration_seconds, priority,
      tags_json, interview_frequency, is_mandatory, is_critical, code_snippet, code_language,
      created_by, approved_by, version, status, content_hash, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `;
  const insertQVerSql = `
    INSERT INTO qb_question_versions (id, organization_id, question_id, version, snapshot_json, changed_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `;

  for (const q of questionsSeed) {
    const hash = qHash(q.title, q.domain, q.role);
    await db.run(
      insertQSql,
      q.id,
      'org_apex',
      q.code,
      q.title,
      q.desc,
      q.domain,
      q.role,
      q.module,
      q.topic,
      q.subtopic,
      q.tech,
      q.ver,
      q.diff,
      q.exp,
      q.type,
      q.ans,
      JSON.stringify(q.alt),
      q.rubric,
      q.marks,
      1,
      q.dur,
      q.prio,
      JSON.stringify(q.tags),
      3,
      q.mand,
      q.crit,
      q.snippet,
      q.lang,
      'usr_hm_apex',
      'usr_admin_apex',
      1,
      QuestionStatus.ACTIVE,
      hash,
      now,
      now,
    );
    await db.run(insertQVerSql, `qv_${q.id}_1`, 'org_apex', q.id, 1, JSON.stringify(q), 'usr_hm_apex', now);
  }

  // Meridian isolated question
  await db.run(
    insertQSql,
    'q_meridian_1',
    'org_meridian',
    'MER-SEC-001',
    'PCI-DSS HSM Key Rotation Protocol',
    'Explain zero-downtime cryptographic key rotation across distributed payment tokenizers.',
    'FinTech Security',
    'Cloud Security Architect',
    'Cryptography',
    'Key Management',
    'HSM Rotation',
    'AWS KMS',
    '2026',
    DifficultyLevel.EXPERT,
    'Principal',
    QuestionType.ARCHITECTURE_DESIGN,
    'Dual-key verification window with versioned key IDs (kid) in envelope headers.',
    '[]',
    '4 pts: Envelope encryption. 6 pts: Zero-downtime dual-read rotation.',
    10,
    1,
    360,
    'Critical',
    JSON.stringify(['pci-dss', 'kms', 'security']),
    1,
    1,
    1,
    '',
    'plaintext',
    'usr_admin_meridian',
    'usr_admin_meridian',
    1,
    QuestionStatus.ACTIVE,
    qHash('PCI-DSS HSM Key Rotation Protocol', 'FinTech Security', 'Cloud Security Architect'),
    now,
    now,
  );

  // Question Collections
  await db.run(
    `INSERT INTO qb_question_collections (id, organization_id, name, description, job_role, created_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    'col_devops_core',
    'org_apex',
    'Senior DevOps Technical Round 1 Set',
    'Balanced core set covering Kubernetes, Linux, Docker, Terraform, AWS, CI/CD, and Incident Communication.',
    'DevOps Engineer',
    'usr_hm_apex',
    now,
  );
  const insertColItemSql = `INSERT INTO qb_question_collection_items (collection_id, question_id, sort_order) VALUES (?, ?, ?)`;
  const coreColItems = ['q_k8s_cni_1', 'q_k8s_yaml_2', 'q_linux_proc_1', 'q_docker_layer_1', 'q_tf_state_1', 'q_aws_iam_1', 'q_cicd_canary_1', 'q_comm_postmortem_1'];
  for (let idx = 0; idx < coreColItems.length; idx++) {
    await db.run(insertColItemSql, 'col_devops_core', coreColItems[idx], idx + 1);
  }

  await db.run(
    `INSERT INTO qb_question_favorites (user_id, question_id, created_at) VALUES (?, ?, ?)`,
    'usr_int_apex',
    'q_k8s_cni_1',
    now,
  );

  // Interview Templates
  await db.run(
    `INSERT INTO int_templates (id, organization_id, name, job_role, rounds_json, default_duration_minutes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    'tpl_devops_loop',
    'org_apex',
    'Senior DevOps 3-Round Assessment Loop',
    'DevOps Engineer',
    JSON.stringify([
      { name: 'Screening', durationMinutes: 30, passingScore: 65, weightage: 15 },
      { name: 'Technical Round 1', durationMinutes: 60, passingScore: 75, weightage: 50 },
      { name: 'Practical & System Design', durationMinutes: 60, passingScore: 75, weightage: 35 },
    ]),
    60,
    now,
  );

  // Interviews
  const insertIntSql = `
    INSERT INTO int_interviews (
      id, organization_id, interview_code, title, candidate_id, job_id, round_name, round_order,
      scheduled_at_utc, ends_at_utc, duration_minutes, timezone, question_collection_id,
      selection_criteria_id, aggregation_mode, blind_evaluation, status, invite_token_hash,
      invite_expires_at, started_at, ended_at, created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `;

  // 1. Live In-Progress Interview (Maya Lin) - ready to join Live Interview Room!
  await db.run(
    insertIntSql,
    'int_live_maya',
    'org_apex',
    'INT-2026-101',
    'Senior DevOps Technical Round 1 — Maya Lin',
    'cand_maya',
    'job_devops_sr',
    'Technical Round 1',
    2,
    inTwoHours,
    inThreeHours,
    60,
    'America/New_York',
    'col_devops_core',
    'crit_devops_sr',
    'average',
    0,
    InterviewStatus.IN_PROGRESS,
    crypto.createHash('sha256').update('invite-maya-live').digest('hex'),
    tomorrowEnd,
    now,
    null,
    'usr_hr_apex',
    now,
    now,
  );

  // 2. Completed & Evaluated Interview (Rohan Kulkarni) - ready for Scorecards, Reports, Hiring Decisions!
  await db.run(
    insertIntSql,
    'int_done_rohan',
    'org_apex',
    'INT-2026-098',
    'Senior DevOps Technical Round 1 — Rohan Kulkarni',
    'cand_rohan',
    'job_devops_sr',
    'Technical Round 1',
    2,
    yesterday,
    yesterdayEnd,
    60,
    'America/New_York',
    'col_devops_core',
    'crit_devops_sr',
    'average',
    0,
    InterviewStatus.DECISION_PENDING,
    crypto.createHash('sha256').update('invite-rohan-done').digest('hex'),
    now,
    yesterday,
    yesterdayEnd,
    'usr_hr_apex',
    yesterday,
    now,
  );

  // 3. Scheduled Future Interview (Sophia Alvarez)
  await db.run(
    insertIntSql,
    'int_sched_sophia',
    'org_apex',
    'INT-2026-105',
    'Staff Backend Distributed Systems — Sophia Alvarez',
    'cand_elena_r',
    'job_be_staff',
    'Technical Round 1',
    1,
    tomorrow,
    tomorrowEnd,
    60,
    'America/New_York',
    null,
    'crit_be_sr',
    'weighted',
    1,
    InterviewStatus.SCHEDULED,
    crypto.createHash('sha256').update('invite-sophia-sched').digest('hex'),
    tomorrowEnd,
    null,
    null,
    'usr_hr_apex',
    now,
    now,
  );

  // Panels
  const insertPanelSql = `INSERT INTO int_panels (id, organization_id, interview_id, user_id, is_lead, weightage, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`;
  await db.run(insertPanelSql, 'pan_1', 'org_apex', 'int_live_maya', 'usr_int_apex', 1, 1.5, now);
  await db.run(insertPanelSql, 'pan_2', 'org_apex', 'int_live_maya', 'usr_int2_apex', 0, 1.0, now);
  await db.run(insertPanelSql, 'pan_3', 'org_apex', 'int_done_rohan', 'usr_int_apex', 1, 1.0, yesterday);
  await db.run(insertPanelSql, 'pan_4', 'org_apex', 'int_done_rohan', 'usr_int2_apex', 0, 1.0, yesterday);
  await db.run(insertPanelSql, 'pan_5', 'org_apex', 'int_sched_sophia', 'usr_int2_apex', 1, 1.0, now);

  // Meeting Rooms
  const insertRoomSql = `INSERT INTO mtg_rooms (id, organization_id, interview_id, room_name, provider, waiting_room_enabled, is_active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;
  await db.run(insertRoomSql, 'room_live_maya', 'org_apex', 'int_live_maya', 'talentgrid-int-live-maya', 'webrtc-ws', 1, 1, now);
  await db.run(insertRoomSql, 'room_sched_sophia', 'org_apex', 'int_sched_sophia', 'talentgrid-int-sched-sophia', 'webrtc-ws', 1, 1, now);

  // Pre-seed 1 published question in Maya's live room so interviewers and candidates see live question sync immediately
  const firstQ = questionsSeed[0];
  await db.run(
    `INSERT INTO qd_published_questions (
      id, organization_id, interview_id, source_question_id, snapshot_json, module, topic, difficulty,
      question_type, max_marks, weightage, expected_duration_seconds, is_mandatory, is_critical,
      status, published_by, published_at, timer_started_at, sort_order
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    'pq_maya_1',
    'org_apex',
    'int_live_maya',
    firstQ.id,
    JSON.stringify({
      id: firstQ.id,
      title: firstQ.title,
      description: firstQ.desc,
      module: firstQ.module,
      topic: firstQ.topic,
      subtopic: firstQ.subtopic,
      difficulty: firstQ.diff,
      questionType: firstQ.type,
      expectedAnswer: firstQ.ans,
      evaluationRubric: firstQ.rubric,
      maxMarks: firstQ.marks,
      codeSnippet: firstQ.snippet,
      codeLanguage: firstQ.lang,
    }),
    firstQ.module,
    firstQ.topic,
    firstQ.diff,
    firstQ.type,
    firstQ.marks,
    1,
    firstQ.dur,
    1,
    1,
    PublishedQuestionStatus.ANSWERING,
    'usr_int_apex',
    now,
    now,
    1,
  );

  // Pre-seed Rohan's completed interview published questions, evaluations, result, and scorecard
  const rohanQuestions = [
    { pqId: 'pq_rohan_1', q: questionsSeed[0], awarded: 8.5, outcome: 'Evaluated' },
    { pqId: 'pq_rohan_2', q: questionsSeed[2], awarded: 8.0, outcome: 'Evaluated' },
    { pqId: 'pq_rohan_3', q: questionsSeed[3], awarded: 9.0, outcome: 'Evaluated' },
    { pqId: 'pq_rohan_4', q: questionsSeed[4], awarded: 7.5, outcome: 'Evaluated' },
    { pqId: 'pq_rohan_5', q: questionsSeed[5], awarded: 8.0, outcome: 'Evaluated' },
    { pqId: 'pq_rohan_6', q: questionsSeed[6], awarded: 7.0, outcome: 'Evaluated' },
    { pqId: 'pq_rohan_7', q: questionsSeed[7], awarded: 8.5, outcome: 'Evaluated' },
  ];

  const insertPQSql = `
    INSERT INTO qd_published_questions (
      id, organization_id, interview_id, source_question_id, snapshot_json, module, topic, difficulty,
      question_type, max_marks, weightage, expected_duration_seconds, is_mandatory, is_critical,
      status, published_by, published_at, answered_at, sort_order
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `;
  const insertEvalSql = `
    INSERT INTO asm_question_evaluations (
      id, organization_id, interview_id, published_question_id, interviewer_id, outcome_type,
      max_marks, awarded_marks, grade, technical_accuracy, conceptual_understanding,
      problem_solving, practical_knowledge, communication, answer_completeness,
      comments, strengths, weaknesses, improvement_areas, is_draft, is_locked, evaluated_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `;

  for (let idx = 0; idx < rohanQuestions.length; idx++) {
    const item = rohanQuestions[idx];
    await db.run(
      insertPQSql,
      item.pqId,
      'org_apex',
      'int_done_rohan',
      item.q.id,
      JSON.stringify({
        id: item.q.id,
        title: item.q.title,
        description: item.q.desc,
        module: item.q.module,
        topic: item.q.topic,
        difficulty: item.q.diff,
        questionType: item.q.type,
        expectedAnswer: item.q.ans,
        evaluationRubric: item.q.rubric,
        maxMarks: item.q.marks,
      }),
      item.q.module,
      item.q.topic,
      item.q.diff,
      item.q.type,
      item.q.marks,
      1,
      item.q.dur,
      item.q.mand,
      item.q.crit,
      PublishedQuestionStatus.EVALUATED,
      'usr_int_apex',
      yesterday,
      yesterday,
      idx + 1,
    );
    await db.run(
      insertEvalSql,
      `ev_${item.pqId}`,
      'org_apex',
      'int_done_rohan',
      item.pqId,
      'usr_int_apex',
      item.outcome,
      item.q.marks,
      item.awarded,
      item.awarded >= 8 ? 'A' : 'B',
      8.5,
      8.0,
      8.2,
      8.5,
      8.5,
      8.0,
      `Solid practical explanation on ${item.q.topic}.`,
      `Clear diagnostic methodology for ${item.q.module}.`,
      'Could expand on edge-case kernel/state tuning.',
      'Practice multi-cluster failure simulation.',
      0,
      1,
      yesterdayEnd,
      yesterdayEnd,
    );
  }

  await db.run(
    `INSERT INTO asm_interviewer_scorecards (
      id, organization_id, interview_id, interviewer_id, recommendation, overall_remarks,
      total_awarded, total_max, overall_percentage, grade, is_locked, submitted_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    'sc_int_rohan_sarah',
    'org_apex',
    'int_done_rohan',
    'usr_int_apex',
    'Strong Hire',
    'Rohan demonstrated strong production DevOps instincts across Kubernetes CNI debugging, Terraform state safety, and incident leadership.',
    56.5,
    70,
    80.71,
    'A',
    1,
    yesterdayEnd,
  );

  // Pre-compute Evaluation Result & Scorecard for Rohan
  const rohanModuleBreakdown = [
    { moduleName: 'Linux', weightage: 10, minimumScore: 50, awarded: 8.0, max: 10, percentage: 80.0, passed: true },
    { moduleName: 'Docker', weightage: 15, minimumScore: 60, awarded: 9.0, max: 10, percentage: 90.0, passed: true },
    { moduleName: 'Kubernetes', weightage: 25, minimumScore: 70, awarded: 8.5, max: 10, percentage: 85.0, passed: true },
    { moduleName: 'Terraform', weightage: 15, minimumScore: 60, awarded: 7.5, max: 10, percentage: 75.0, passed: true },
    { moduleName: 'AWS', weightage: 20, minimumScore: 60, awarded: 8.0, max: 10, percentage: 80.0, passed: true },
    { moduleName: 'CI/CD', weightage: 10, minimumScore: 50, awarded: 7.0, max: 10, percentage: 70.0, passed: true },
    { moduleName: 'Communication', weightage: 5, minimumScore: 50, awarded: 8.5, max: 10, percentage: 85.0, passed: true },
  ];
  const rohanRuleResults = [
    { ruleId: 'rule_min_overall', ruleType: 'MIN_OVERALL_SCORE', label: 'Weighted Overall Passing Score >= 75%', logicalGroup: 'AND', requiredValue: '75%', actualValue: '81.25%', passed: true },
    { ruleId: 'rule_k8s_mandatory', ruleType: 'MIN_MODULE_SCORE', label: 'Mandatory Kubernetes Module Score >= 70%', target: 'Kubernetes', logicalGroup: 'AND', requiredValue: '70%', actualValue: '85.00%', passed: true },
    { ruleId: 'rule_min_eval_q', ruleType: 'MIN_EVALUATED_QUESTIONS', label: 'Minimum Evaluated Questions >= 4', logicalGroup: 'AND', requiredValue: '4', actualValue: '7', passed: true },
    { ruleId: 'rule_max_crit_fail', ruleType: 'MAX_FAILED_CRITICAL_QUESTIONS', label: 'Maximum Failed Critical Questions <= 0', logicalGroup: 'AND', requiredValue: '0', actualValue: '0', passed: true },
  ];

  await db.run(
    `INSERT INTO eval_interview_results (
      id, organization_id, interview_id, criteria_id, criteria_version, eligibility_status,
      overall_percentage, weighted_percentage, grade, module_breakdown_json, rule_results_json,
      coverage_json, evaluated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    'res_rohan_1',
    'org_apex',
    'int_done_rohan',
    'crit_devops_sr',
    1,
    EvaluationResultStatus.CLEARED,
    80.71,
    81.25,
    'A',
    JSON.stringify(rohanModuleBreakdown),
    JSON.stringify(rohanRuleResults),
    JSON.stringify({ published: 7, answered: 7, skipped: 0, withdrawn: 0, evaluated: 7, coveragePct: 100 }),
    yesterdayEnd,
  );

  // Notification Templates & Initial Notification Log
  const insertNotifTplSql = `INSERT INTO notif_templates (id, organization_id, event_type, subject_template, body_template, updated_at) VALUES (?, ?, ?, ?, ?, ?)`;
  await db.run(insertNotifTplSql, 'ntpl_otp', 'org_apex', 'LOGIN_OTP', 'Your {{organizationName}} Verification Code', 'Use one-time code {{otp}} to sign in. Expires in {{expiryMinutes}} minutes.', now);
  await db.run(insertNotifTplSql, 'ntpl_invite', 'org_apex', 'CANDIDATE_INVITATION', 'Interview Scheduled: {{jobTitle}} at {{organizationName}}', 'Hello {{candidateName}}, your {{roundName}} is scheduled for {{scheduledTime}}. Join securely via {{meetingUrl}}.', now);
  await db.run(insertNotifTplSql, 'ntpl_result', 'org_apex', 'CANDIDATE_RESULT', 'Update on Your {{jobTitle}} Interview with {{organizationName}}', 'Hello {{candidateName}}, your application status has been updated to: {{decision}}.', now);

  await db.run(
    `INSERT INTO notif_notifications (
      id, organization_id, recipient_user_id, recipient_email, event_type, subject, body_preview,
      status, provider, idempotency_key, is_read, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    'notif_seed_1',
    'org_apex',
    'usr_hm_apex',
    'hm@apexcloud.io',
    'SCORECARD_GENERATED',
    'Scorecard Ready: Rohan Kulkarni (Senior DevOps Engineer)',
    'Automated Selection Engine status: Cleared (81.25% weighted). Ready for Hiring Manager decision.',
    'delivered',
    'system',
    'seed-notif-1',
    0,
    now,
  );

  // Audit Log Seeds
  const insertAuditSql = `
    INSERT INTO audit_logs (id, organization_id, actor_id, actor_email, action, resource_type, resource_id, correlation_id, metadata_json, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `;
  await db.run(insertAuditSql, 'aud_1', 'org_apex', 'usr_super', 'superadmin@talentgrid.io', 'organization.created', 'organization', 'org_apex', 'cor_seed_001', JSON.stringify({ name: 'Apex Cloud Systems' }), now);
  await db.run(insertAuditSql, 'aud_2', 'org_apex', 'usr_hm_apex', 'hm@apexcloud.io', 'selection_criteria.created', 'selection_criteria', 'crit_devops_sr', 'cor_seed_002', JSON.stringify({ version: 1, overallPassingScore: 75 }), now);
  await db.run(insertAuditSql, 'aud_3', 'org_apex', 'usr_int_apex', 'interviewer@apexcloud.io', 'assessment.scorecard_submitted', 'interview', 'int_done_rohan', 'cor_seed_003', JSON.stringify({ weightedPercentage: 81.25, recommendation: 'Strong Hire' }), yesterdayEnd);
}
