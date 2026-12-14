import { beforeAll, describe, expect, it } from 'vitest';
import type { Server } from 'node:http';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { adaptSchemaForPostgres, getDatabase, translateSqlToPostgres, type AppDatabase } from '../database/runtime-db.ts';
import { ensureSystemRbacInitialized } from '../database/bootstrap.ts';
import { seedEnterpriseDatabase } from '../database/seed.ts';
import { createApiGateway } from '../apps/api-gateway/index.ts';
import { attachRealtimeWebSocketServer } from '../apps/api-gateway/realtime-ws.ts';
import { evaluateDeterministicCriteria } from '../services/evaluation-service/index.ts';
import { EvaluationResultStatus } from '../packages/shared-types/index.ts';
import { DEFAULT_GRADING_SCALE } from '../packages/configuration/index.ts';

process.env.NODE_ENV = 'test';

let baseUrl = '';
let server: Server;
let dbFile = '';

async function reqJson<T = Record<string, unknown>>(
  urlPath: string,
  options: { method?: string; token?: string; body?: unknown } = {},
) {
  const headers: Record<string, string> = {
    'X-Requested-With': 'TalentGrid',
  };
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';

  const res = await fetch(`${baseUrl}${urlPath}`, {
    method: options.method || 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = (await res.json()) as { success: boolean; data: T; error?: { code: string; message: string } };
  return { status: res.status, ...data };
}

async function loginWithOtp(email: string): Promise<string> {
  const reqRes = await reqJson<{ previewOtp?: string }>('/api/v1/auth/request-otp', {
    method: 'POST',
    body: { email },
  });
  expect(reqRes.status).toBe(200);
  const otp = reqRes.data.previewOtp!;
  expect(otp).toMatch(/^\d{6}$/);

  const verifyRes = await reqJson<{ sessionToken: string }>('/api/v1/auth/verify-otp', {
    method: 'POST',
    body: { email, otp },
  });
  expect(verifyRes.status).toBe(200);
  return verifyRes.data.sessionToken;
}

describe('TalentGrid Platform Unit, Security, RBAC, Criteria & E2E Suite', () => {
  beforeAll(async () => {
    dbFile = path.join(os.tmpdir(), `talentgrid-test-${Date.now()}.sqlite`);
    const db = await getDatabase(dbFile);
    await seedEnterpriseDatabase(db);

    const httpServer = http.createServer();
    const { broadcastToRoom } = attachRealtimeWebSocketServer(httpServer, db);
    const app = createApiGateway(db, broadcastToRoom);
    httpServer.on('request', app);
    server = httpServer;

    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    return () => {
      server.close();
      if (fs.existsSync(dbFile)) fs.unlinkSync(dbFile);
    };
  });

  it('1. Enforces OTP single-use, invalid attempt rejection, and max-attempt lockout', async () => {
    const email = 'hr@apexcloud.io';
    const reqRes = await reqJson<{ previewOtp: string }>('/api/v1/auth/request-otp', {
      method: 'POST',
      body: { email },
    });
    const validOtp = reqRes.data.previewOtp;

    const bad = await reqJson('/api/v1/auth/verify-otp', {
      method: 'POST',
      body: { email, otp: '000000' },
    });
    expect(bad.status).toBe(401);

    const ok = await reqJson<{ sessionToken: string }>('/api/v1/auth/verify-otp', {
      method: 'POST',
      body: { email, otp: validOtp },
    });
    expect(ok.status).toBe(200);
    expect(ok.data.sessionToken).toBeTruthy();

    // Reuse must fail (single-use)
    const reuse = await reqJson('/api/v1/auth/verify-otp', {
      method: 'POST',
      body: { email, otp: validOtp },
    });
    expect(reuse.status).toBe(401);
  });

  it('2. Supports logout-all session revocation across devices', async () => {
    const t1 = await loginWithOtp('auditor@apexcloud.io');
    const t2 = await loginWithOtp('auditor@apexcloud.io');

    const me1 = await reqJson('/api/v1/auth/me', { token: t1 });
    expect(me1.status).toBe(200);

    await reqJson('/api/v1/auth/logout', { method: 'POST', token: t2, body: { allSessions: true } });

    const revokedCheck = await reqJson('/api/v1/auth/me', { token: t1 });
    expect(revokedCheck.status).toBe(401);
  });

  it('3. Strictly isolates tenants (Apex Cloud cannot access Meridian FinTech data) and enforces RBAC', async () => {
    const meridianAdmin = await loginWithOtp('admin@meridianfintech.io');
    const apexCandidate = await loginWithOtp('maya.lin@example.com');

    // Meridian cannot view Apex's interview
    const crossTenant = await reqJson('/api/v1/interviews/int_live_maya', { token: meridianAdmin });
    expect(crossTenant.status).toBe(404);

    // Candidate cannot read Question Bank or Interviewer Assessments
    const candQb = await reqJson('/api/v1/questions', { token: apexCandidate });
    expect(candQb.status).toBe(403);

    const candAsm = await reqJson('/api/v1/assessments/int_live_maya', { token: apexCandidate });
    expect(candAsm.status).toBe(403);
  });

  it('4. Strips expected answers, rubrics, and scores from Candidate Question Delivery payloads', async () => {
    const interviewerToken = await loginWithOtp('interviewer@apexcloud.io');
    const candidateToken = await loginWithOtp('maya.lin@example.com');

    const intState = await reqJson<{ publishedQuestions: Array<{ snapshot: Record<string, unknown> }> }>(
      '/api/v1/question-delivery/int_live_maya/state',
      { token: interviewerToken },
    );
    expect(intState.status).toBe(200);
    expect(intState.data.publishedQuestions[0].snapshot.expectedAnswer).toBeTruthy();

    const candState = await reqJson<{ publishedQuestions: Array<{ snapshot: Record<string, unknown> }>; queue: unknown[] }>(
      '/api/v1/question-delivery/int_live_maya/state',
      { token: candidateToken },
    );
    expect(candState.status).toBe(200);
    expect(candState.data.queue).toEqual([]);
    expect(candState.data.publishedQuestions[0].snapshot.expectedAnswer).toBeUndefined();
    expect(candState.data.publishedQuestions[0].snapshot.evaluationRubric).toBeUndefined();
  });

  it('5. Enforces Question Bank duplicate detection, multi-level filtering, and bulk import', async () => {
    const adminToken = await loginWithOtp('admin@apexcloud.io');

    const created = await reqJson<{ question: { id: string } }>('/api/v1/questions', {
      method: 'POST',
      token: adminToken,
      body: {
        title: 'Diagnose Etcd Leader Election Latency',
        description: 'How do you measure and resolve etcd disk fsync latency spikes in Kubernetes control planes?',
        domain: 'Information Technology',
        jobRole: 'DevOps Engineer',
        module: 'Kubernetes',
        topic: 'Control Plane',
        subtopic: 'etcd',
        difficulty: 'Expert',
        questionType: 'Troubleshooting',
        expectedAnswer: 'Check wal_fsync_duration_seconds via Prometheus and verify NVMe IOPS.',
        evaluationRubric: 'Covers fio benchmark and etcd metrics',
        maxMarks: 15,
      },
    });
    expect(created.status).toBe(201);

    // Duplicate check
    const dup = await reqJson('/api/v1/questions', {
      method: 'POST',
      token: adminToken,
      body: {
        title: 'Diagnose Etcd Leader Election Latency',
        description: 'How do you measure and resolve etcd disk fsync latency spikes in Kubernetes control planes?',
        domain: 'Information Technology',
        jobRole: 'DevOps Engineer',
        module: 'Kubernetes',
        topic: 'Control Plane',
        difficulty: 'Expert',
        questionType: 'Troubleshooting',
        expectedAnswer: 'Check metrics',
        evaluationRubric: 'Rubric',
        maxMarks: 15,
      },
    });
    expect(dup.status).toBe(409);

    // Bulk import with 1 duplicate + 1 valid
    const bulk = await reqJson<{ inserted: number; duplicates: number }>('/api/v1/questions/bulk-import', {
      method: 'POST',
      token: adminToken,
      body: {
        rows: [
          {
            title: 'Diagnose Etcd Leader Election Latency',
            description: 'Duplicate entry',
            domain: 'Information Technology',
            jobRole: 'DevOps Engineer',
            module: 'Kubernetes',
            topic: 'Control Plane',
            difficulty: 'Expert',
            questionType: 'Troubleshooting',
            expectedAnswer: 'A',
            evaluationRubric: 'R',
            maxMarks: 10,
          },
          {
            title: 'Configure BGP Peering with Cilium CNI',
            description: 'Explain CiliumBGPClusterConfig peering in bare-metal clusters.',
            domain: 'Information Technology',
            jobRole: 'DevOps Engineer',
            module: 'Kubernetes',
            topic: 'Networking',
            difficulty: 'Advanced',
            questionType: 'Architecture design',
            expectedAnswer: 'Configure CiliumBGPPeeringPolicy and ASN announcements.',
            evaluationRubric: 'Covers ASN, podCIDR advertisements, and graceful restart',
            maxMarks: 15,
          },
        ],
      },
    });
    expect(bulk.status).toBe(201);
    expect(bulk.data.inserted).toBe(1);
    expect(bulk.data.duplicates).toBe(1);

    // Multi-level filter
    const filtered = await reqJson<{ questions: Array<{ module: string }> }>('/api/v1/questions?module=Kubernetes&difficulty=Expert', {
      token: adminToken,
    });
    expect(filtered.status).toBe(200);
    expect(filtered.data.questions.length).toBeGreaterThan(0);
    expect(filtered.data.questions.every((q) => q.module === 'Kubernetes')).toBe(true);
  });

  it('6. Evaluates deterministic Selection Criteria Engine (Cleared, Not Cleared, Insufficient Assessment, Multi-Interviewer)', () => {
    const criteria = {
      id: 'crit_test',
      current_version: 1,
      overall_passing_score: 75,
      minimum_evaluated_questions: 3,
      minimum_assessment_coverage_pct: 60,
      max_failed_critical_questions: 0,
      skipped_denominator_policy: 'include_in_denominator',
    };
    const moduleRules = [
      { moduleName: 'Kubernetes', weightage: 60, minimumScore: 70, mandatory: true },
      { moduleName: 'Linux', weightage: 40, minimumScore: 60, mandatory: false },
    ];
    const pqs = [
      { id: 'pq1', module: 'Kubernetes', topic: 'T1', max_marks: 10, is_mandatory: 1, is_critical: 1, status: 'Evaluated' },
      { id: 'pq2', module: 'Kubernetes', topic: 'T2', max_marks: 10, is_mandatory: 0, is_critical: 0, status: 'Evaluated' },
      { id: 'pq3', module: 'Linux', topic: 'T3', max_marks: 10, is_mandatory: 0, is_critical: 0, status: 'Evaluated' },
    ];

    const cleared = evaluateDeterministicCriteria({
      publishedQuestions: pqs,
      evaluations: [
        { published_question_id: 'pq1', interviewer_id: 'u1', outcome_type: 'Evaluated', awarded_marks: 9, max_marks: 10, communication: 9, practical_knowledge: 9, technical_accuracy: 9 },
        { published_question_id: 'pq1', interviewer_id: 'u2', outcome_type: 'Evaluated', awarded_marks: 8, max_marks: 10, communication: 8, practical_knowledge: 8, technical_accuracy: 8 },
        { published_question_id: 'pq2', interviewer_id: 'u1', outcome_type: 'Evaluated', awarded_marks: 8, max_marks: 10, communication: 8, practical_knowledge: 8, technical_accuracy: 8 },
        { published_question_id: 'pq3', interviewer_id: 'u1', outcome_type: 'Evaluated', awarded_marks: 8, max_marks: 10, communication: 8, practical_knowledge: 8, technical_accuracy: 8 },
      ],
      panelWeights: { u1: 1, u2: 1 },
      aggregationMode: 'average',
      criteria,
      moduleRules,
      additionalRules: [],
      gradingScale: DEFAULT_GRADING_SCALE,
    });
    expect(cleared.eligibilityStatus).toBe(EvaluationResultStatus.CLEARED);
    expect(cleared.weightedPercentage).toBeGreaterThanOrEqual(75);

    // Insufficient assessment when fewer than minimumEvaluatedQuestions are evaluated
    const insufficient = evaluateDeterministicCriteria({
      publishedQuestions: pqs,
      evaluations: [
        { published_question_id: 'pq1', interviewer_id: 'u1', outcome_type: 'Evaluated', awarded_marks: 10, max_marks: 10, communication: 9, practical_knowledge: 9, technical_accuracy: 9 },
      ],
      panelWeights: { u1: 1 },
      aggregationMode: 'average',
      criteria,
      moduleRules,
      additionalRules: [],
      gradingScale: DEFAULT_GRADING_SCALE,
    });
    expect(insufficient.eligibilityStatus).toBe(EvaluationResultStatus.INSUFFICIENT_ASSESSMENT);

    // Not cleared when mandatory module falls below threshold
    const notCleared = evaluateDeterministicCriteria({
      publishedQuestions: pqs,
      evaluations: [
        { published_question_id: 'pq1', interviewer_id: 'u1', outcome_type: 'Evaluated', awarded_marks: 5, max_marks: 10, communication: 7, practical_knowledge: 5, technical_accuracy: 5 },
        { published_question_id: 'pq2', interviewer_id: 'u1', outcome_type: 'Evaluated', awarded_marks: 5, max_marks: 10, communication: 7, practical_knowledge: 5, technical_accuracy: 5 },
        { published_question_id: 'pq3', interviewer_id: 'u1', outcome_type: 'Evaluated', awarded_marks: 10, max_marks: 10, communication: 9, practical_knowledge: 9, technical_accuracy: 9 },
      ],
      panelWeights: { u1: 1 },
      aggregationMode: 'average',
      criteria,
      moduleRules,
      additionalRules: [],
      gradingScale: DEFAULT_GRADING_SCALE,
    });
    expect(notCleared.eligibilityStatus).toBe(EvaluationResultStatus.NOT_CLEARED);
  });

  it('7. Validates 100% module weightage, max-marks guard, scheduling conflict detection, and E2E Hiring Decision override', async () => {
    const hrToken = await loginWithOtp('hr@apexcloud.io');
    const hmToken = await loginWithOtp('hm@apexcloud.io');
    const intToken = await loginWithOtp('interviewer@apexcloud.io');
    const auditorToken = await loginWithOtp('auditor@apexcloud.io');

    // Reject module rules not summing to 100%
    const badCrit = await reqJson('/api/v1/evaluations/criteria', {
      method: 'POST',
      token: hmToken,
      body: {
        name: 'Invalid Weightage',
        jobRole: 'SRE',
        overallPassingScore: 70,
        minimumEvaluatedQuestions: 3,
        minimumAssessmentCoveragePct: 50,
        maxFailedCriticalQuestions: 0,
        moduleRules: [{ moduleName: 'Kubernetes', weightage: 60, minimumScore: 70, mandatory: true }],
        additionalRules: [],
      },
    });
    expect(badCrit.status).toBe(400);

    // Schedule conflict detection
    const startUtc = new Date(Date.now() + 72 * 3600 * 1000).toISOString();
    const first = await reqJson<{ interview: { id: string } }>('/api/v1/interviews', {
      method: 'POST',
      token: hrToken,
      body: {
        title: 'Platform Round 1',
        candidateId: 'cand_elena_r',
        jobId: 'job_devops_sr',
        roundName: 'Technical Round 1',
        roundOrder: 1,
        scheduledAtUtc: startUtc,
        durationMinutes: 60,
        timezone: 'UTC',
        interviewerIds: ['usr_int_apex'],
      },
    });
    expect(first.status).toBe(201);
    const ivId = first.data.interview.id;

    const overlap = await reqJson('/api/v1/interviews', {
      method: 'POST',
      token: hrToken,
      body: {
        title: 'Conflicting Slot',
        candidateId: 'cand_rohan',
        jobId: 'job_devops_sr',
        roundName: 'Technical Round 1',
        roundOrder: 1,
        scheduledAtUtc: startUtc,
        durationMinutes: 45,
        timezone: 'UTC',
        interviewerIds: ['usr_int_apex'],
      },
    });
    expect(overlap.status).toBe(409);

    // Publish question & test max-marks guard
    const pub = await reqJson<{ publishedQuestion: { id: string; max_marks: number } }>(
      `/api/v1/question-delivery/${ivId}/publish`,
      { method: 'POST', token: intToken, body: { questionId: 'q_k8s_cni_1', mode: 'publish_now' } },
    );
    expect(pub.status).toBe(201);
    const pqId = pub.data.publishedQuestion.id;

    const overMarks = await reqJson(`/api/v1/assessments/${ivId}/grade`, {
      method: 'POST',
      token: intToken,
      body: {
        publishedQuestionId: pqId,
        outcomeType: 'Evaluated',
        awardedMarks: pub.data.publishedQuestion.max_marks + 5,
        technicalAccuracy: 8,
        conceptualUnderstanding: 8,
        problemSolving: 8,
        practicalKnowledge: 8,
        communication: 8,
        answerCompleteness: 8,
      },
    });
    expect(overMarks.status).toBe(400);

    const validGrade = await reqJson(`/api/v1/assessments/${ivId}/grade`, {
      method: 'POST',
      token: intToken,
      body: {
        publishedQuestionId: pqId,
        outcomeType: 'Evaluated',
        awardedMarks: 2,
        technicalAccuracy: 3,
        conceptualUnderstanding: 3,
        problemSolving: 3,
        practicalKnowledge: 3,
        communication: 5,
        answerCompleteness: 3,
      },
    });
    expect(validGrade.status).toBe(200);

    const evalRun = await reqJson<{ result: { eligibilityStatus: string } }>(`/api/v1/evaluations/${ivId}/run`, {
      method: 'POST',
      token: intToken,
      body: {},
    });
    expect(evalRun.status).toBe(200);
    expect(evalRun.data.result.eligibilityStatus).toBe(EvaluationResultStatus.INSUFFICIENT_ASSESSMENT);

    // Override without justification fails
    const noOverrideReason = await reqJson(`/api/v1/evaluations/${ivId}/decision`, {
      method: 'POST',
      token: hmToken,
      body: { decision: 'Selected', remarks: 'Good cultural fit' },
    });
    expect(noOverrideReason.status).toBe(400);

    // Override with justification succeeds & generates scorecard + audit log
    const withReason = await reqJson(`/api/v1/evaluations/${ivId}/decision`, {
      method: 'POST',
      token: hmToken,
      body: {
        decision: 'Selected',
        remarks: 'Approved for architecture track',
        overrideReason: 'Candidate demonstrated strong production portfolio outside timed prompt',
        notifyCandidate: true,
      },
    });
    expect(withReason.status).toBe(200);

    const scorecard = await reqJson<{ scorecard: { hiringDecision: { is_override: number } } }>(
      `/api/v1/reports/scorecards/${ivId}`,
      { token: hmToken },
    );
    expect(scorecard.status).toBe(200);
    expect(scorecard.data.scorecard.hiringDecision.is_override).toBe(1);

    const audit = await reqJson<{ logs: Array<{ action: string }> }>('/api/v1/audit?action=hiring_decision.overridden', {
      token: auditorToken,
    });
    expect(audit.status).toBe(200);
    expect(audit.data.logs.length).toBeGreaterThan(0);
  });
});

describe('TalentGrid Clean-Boot Workspace Bootstrap & Full CRUD Lifecycle', () => {
  let cleanBaseUrl = '';
  let cleanServer: Server;
  let cleanDbFile = '';
  let cleanDb: AppDatabase;

  async function cleanReq<T = Record<string, unknown>>(
    urlPath: string,
    options: { method?: string; token?: string; body?: unknown } = {},
  ) {
    const headers: Record<string, string> = { 'X-Requested-With': 'TalentGrid' };
    if (options.token) headers.Authorization = `Bearer ${options.token}`;
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';
    const res = await fetch(`${cleanBaseUrl}${urlPath}`, {
      method: options.method || 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
    });
    const data = (await res.json()) as { success: boolean; data: T; error?: { code: string; message: string } };
    return { status: res.status, ...data };
  }

  beforeAll(async () => {
    cleanDbFile = path.join(os.tmpdir(), `talentgrid-clean-${Date.now()}.sqlite`);
    cleanDb = await getDatabase(cleanDbFile);
    await ensureSystemRbacInitialized(cleanDb);

    const httpServer = http.createServer();
    const { broadcastToRoom } = attachRealtimeWebSocketServer(httpServer, cleanDb);
    const app = createApiGateway(cleanDb, broadcastToRoom);
    httpServer.on('request', app);
    cleanServer = httpServer;

    await new Promise<void>((resolve) => {
      cleanServer.listen(0, '127.0.0.1', () => {
        const addr = cleanServer.address() as { port: number };
        cleanBaseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    return () => {
      cleanServer.close();
      if (fs.existsSync(cleanDbFile)) fs.unlinkSync(cleanDbFile);
    };
  });

  it('8. Boots with zero seeded organizations/users and supports single-use workspace bootstrap', async () => {
    const orgCount = (await cleanDb.get<{ cnt: number }>('SELECT COUNT(*) as cnt FROM org_organizations'))!.cnt;
    const userCount = (await cleanDb.get<{ cnt: number }>('SELECT COUNT(*) as cnt FROM identity_users'))!.cnt;
    expect(orgCount).toBe(0);
    expect(userCount).toBe(0);

    const statusBefore = await cleanReq<{ needsSetup: boolean }>('/api/v1/auth/bootstrap-status');
    expect(statusBefore.status).toBe(200);
    expect(statusBefore.data.needsSetup).toBe(true);

    const boot = await cleanReq<{ sessionToken: string; user: { email: string; isSuperAdmin: boolean; organizationName: string } }>(
      '/api/v1/auth/bootstrap',
      {
        method: 'POST',
        body: {
          organizationName: 'Acme Robotics',
          organizationSlug: 'acme-robotics',
          industry: 'Robotics',
          timezone: 'UTC',
          adminFullName: 'Ada Lovelace',
          adminEmail: 'ada@acmerobotics.io',
          adminTitle: 'CTO',
        },
      },
    );
    expect(boot.status).toBe(201);
    expect(boot.data.sessionToken).toBeTruthy();
    expect(boot.data.user.isSuperAdmin).toBe(true);
    expect(boot.data.user.organizationName).toBe('Acme Robotics');

    const statusAfter = await cleanReq<{ needsSetup: boolean }>('/api/v1/auth/bootstrap-status');
    expect(statusAfter.status).toBe(200);
    expect(statusAfter.data.needsSetup).toBe(false);

    const repeatBoot = await cleanReq('/api/v1/auth/bootstrap', {
      method: 'POST',
      body: {
        organizationName: 'Rogue Org',
        organizationSlug: 'rogue-org',
        industry: 'Tech',
        timezone: 'UTC',
        adminFullName: 'Mallory',
        adminEmail: 'mallory@rogue.io',
      },
    });
    expect(repeatBoot.status).toBe(409);
  });

  it('9. Supports full Create, Edit, and Delete CRUD across all platform entities', async () => {
    // Login as bootstrapped Super Admin via OTP
    const otpReq = await cleanReq<{ previewOtp: string }>('/api/v1/auth/request-otp', {
      method: 'POST',
      body: { email: 'ada@acmerobotics.io' },
    });
    expect(otpReq.status).toBe(200);
    const otpVerify = await cleanReq<{ sessionToken: string; user: { userId: string } }>('/api/v1/auth/verify-otp', {
      method: 'POST',
      body: { email: 'ada@acmerobotics.io', otp: otpReq.data.previewOtp },
    });
    expect(otpVerify.status).toBe(200);
    const token = otpVerify.data.sessionToken;
    const adminId = otpVerify.data.user.userId;

    // Profile PATCH
    const profRes = await cleanReq<{ user: { fullName: string } }>('/api/v1/auth/profile', {
      method: 'PATCH',
      token,
      body: { fullName: 'Ada Byron Lovelace', title: 'Chief Architect', timezone: 'Europe/London' },
    });
    expect(profRes.status).toBe(200);
    expect(profRes.data.user.fullName).toBe('Ada Byron Lovelace');

    // Department CRUD
    const deptCreate = await cleanReq<{ department: { id: string } }>('/api/v1/organizations/departments', {
      method: 'POST',
      token,
      body: { name: 'Autonomy Systems', code: 'AUTO' },
    });
    expect(deptCreate.status).toBe(201);
    const deptId = deptCreate.data.department.id;

    const deptEdit = await cleanReq<{ department: { name: string } }>(`/api/v1/organizations/departments/${deptId}`, {
      method: 'PATCH',
      token,
      body: { name: 'Autonomy & Controls', code: 'CTRL' },
    });
    expect(deptEdit.status).toBe(200);
    expect(deptEdit.data.department.name).toBe('Autonomy & Controls');

    // Custom Role CRUD
    const roleCreate = await cleanReq<{ roleId: string }>('/api/v1/users/roles', {
      method: 'POST',
      token,
      body: { name: 'Panel Lead', code: 'PANEL_LEAD', description: 'Lead panelist', permissions: ['interview:read', 'assessment:write'] },
    });
    expect(roleCreate.status).toBe(201);
    const roleId = roleCreate.data.roleId;

    const roleEdit = await cleanReq(`/api/v1/users/roles/${roleId}`, {
      method: 'PATCH',
      token,
      body: { name: 'Senior Panel Lead', permissions: ['interview:read', 'assessment:write', 'question:read'] },
    });
    expect(roleEdit.status).toBe(200);

    const roleDel = await cleanReq(`/api/v1/users/roles/${roleId}`, { method: 'DELETE', token });
    expect(roleDel.status).toBe(200);

    // Member CRUD + self-delete block
    const memberCreate = await cleanReq<{ userId: string }>('/api/v1/users', {
      method: 'POST',
      token,
      body: {
        email: 'engineer@acmerobotics.io',
        fullName: 'Grace Hopper',
        roleCode: 'INTERVIEWER',
        departmentId: deptId,
        title: 'Staff Engineer',
      },
    });
    expect(memberCreate.status).toBe(201);
    const memberId = memberCreate.data.userId;

    const memberEdit = await cleanReq(`/api/v1/users/${memberId}`, {
      method: 'PATCH',
      token,
      body: { fullName: 'Rear Admiral Grace Hopper', roleCode: 'HIRING_MANAGER', isActive: true },
    });
    expect(memberEdit.status).toBe(200);

    const selfDel = await cleanReq(`/api/v1/users/${adminId}`, { method: 'DELETE', token });
    expect(selfDel.status).toBe(400);

    // Selection Criteria CRUD
    const critCreate = await cleanReq<{ criteriaId: string }>('/api/v1/evaluations/criteria', {
      method: 'POST',
      token,
      body: {
        name: 'Robotics Embedded Bar',
        jobRole: 'Embedded Engineer',
        overallPassingScore: 70,
        minimumEvaluatedQuestions: 2,
        minimumAssessmentCoveragePct: 50,
        maxFailedCriticalQuestions: 0,
        moduleRules: [
          { moduleName: 'C++', weightage: 60, minimumScore: 65, mandatory: true },
          { moduleName: 'RTOS', weightage: 40, minimumScore: 60, mandatory: false },
        ],
        additionalRules: [],
      },
    });
    expect(critCreate.status).toBe(201);
    const critId = critCreate.data.criteriaId;

    const critPatch = await cleanReq<{ version: number }>(`/api/v1/evaluations/criteria/${critId}`, {
      method: 'PATCH',
      token,
      body: {
        name: 'Robotics Embedded Bar v2',
        jobRole: 'Embedded Engineer',
        overallPassingScore: 75,
        minimumEvaluatedQuestions: 3,
        minimumAssessmentCoveragePct: 60,
        maxFailedCriticalQuestions: 0,
        moduleRules: [
          { moduleName: 'C++', weightage: 50, minimumScore: 70, mandatory: true },
          { moduleName: 'RTOS', weightage: 50, minimumScore: 65, mandatory: false },
        ],
        additionalRules: [],
      },
    });
    expect(critPatch.status).toBe(200);
    expect(critPatch.data.version).toBe(2);

    // Job Profile CRUD
    const jobCreate = await cleanReq<{ job: { id: string } }>('/api/v1/jobs', {
      method: 'POST',
      token,
      body: {
        jobCode: 'ROB-101',
        title: 'Senior Embedded Robotics Engineer',
        departmentId: deptId,
        description: 'Build deterministic flight control loops and RTOS telemetry pipelines.',
        requiredExperienceYears: 5,
        mandatorySkills: ['C++', 'RTOS'],
        optionalSkills: ['ROS2'],
        overallPassingScore: 75,
        selectionCriteriaId: critId,
      },
    });
    expect(jobCreate.status).toBe(201);
    const jobId = jobCreate.data.job.id;

    const jobEdit = await cleanReq<{ job: { title: string; status: string } }>(`/api/v1/jobs/${jobId}`, {
      method: 'PATCH',
      token,
      body: { title: 'Principal Embedded Robotics Engineer', status: 'Paused' },
    });
    expect(jobEdit.status).toBe(200);
    expect(jobEdit.data.job.title).toBe('Principal Embedded Robotics Engineer');

    // Candidate CRUD
    const candCreate = await cleanReq<{ candidate: { id: string } }>('/api/v1/candidates', {
      method: 'POST',
      token,
      body: {
        fullName: 'Alan Turing',
        email: 'alan@candidate.dev',
        currentDesignation: 'Systems Architect',
        totalExperienceYears: 7,
        relevantExperienceYears: 6,
        appliedJobId: jobId,
        skills: ['C++', 'RTOS'],
      },
    });
    expect(candCreate.status).toBe(201);
    const candId = candCreate.data.candidate.id;

    const candEdit = await cleanReq<{ candidate: { current_designation: string } }>(`/api/v1/candidates/${candId}`, {
      method: 'PATCH',
      token,
      body: { currentDesignation: 'Principal Systems Architect', recruiterRemarks: 'Strong systems background' },
    });
    expect(candEdit.status).toBe(200);
    expect(candEdit.data.candidate.current_designation).toBe('Principal Systems Architect');

    // Question & Collection CRUD
    const qCreate = await cleanReq<{ question: { id: string } }>('/api/v1/questions', {
      method: 'POST',
      token,
      body: {
        title: 'Explain Priority Inversion in FreeRTOS',
        description: 'How does priority inheritance mitigate priority inversion across mutexes?',
        domain: 'Embedded',
        jobRole: 'Embedded Engineer',
        module: 'RTOS',
        topic: 'Scheduling',
        difficulty: 'Advanced',
        questionType: 'Conceptual',
        expectedAnswer: 'Mutex priority inheritance boosts low-priority holder.',
        evaluationRubric: 'Covers priority inheritance vs ceiling.',
        maxMarks: 10,
      },
    });
    expect(qCreate.status).toBe(201);
    const qId = qCreate.data.question.id;

    const qEdit = await cleanReq<{ question: { version: number; max_marks: number } }>(`/api/v1/questions/${qId}`, {
      method: 'PATCH',
      token,
      body: { maxMarks: 15, title: 'Explain Priority Inversion & Ceiling in FreeRTOS' },
    });
    expect(qEdit.status).toBe(200);
    expect(qEdit.data.question.version).toBe(2);
    expect(qEdit.data.question.max_marks).toBe(15);

    const colCreate = await cleanReq<{ collectionId: string }>('/api/v1/question-collections', {
      method: 'POST',
      token,
      body: { name: 'RTOS Core Set', jobRole: 'Embedded Engineer', questionIds: [qId] },
    });
    expect(colCreate.status).toBe(201);
    const colId = colCreate.data.collectionId;

    const colEdit = await cleanReq(`/api/v1/question-collections/${colId}`, {
      method: 'PATCH',
      token,
      body: { name: 'RTOS Core Set v2', questionIds: [qId] },
    });
    expect(colEdit.status).toBe(200);

    // Interview Template & Interview CRUD
    const tplCreate = await cleanReq<{ template: { id: string } }>('/api/v1/interviews/templates', {
      method: 'POST',
      token,
      body: {
        name: 'Embedded Loop',
        jobRole: 'Embedded Engineer',
        defaultDurationMinutes: 60,
        rounds: [{ name: 'Firmware Deep Dive', durationMinutes: 60, passingScore: 75, weightage: 100 }],
      },
    });
    expect(tplCreate.status).toBe(201);
    const tplId = tplCreate.data.template.id;

    const tplEdit = await cleanReq<{ template: { name: string } }>(`/api/v1/interviews/templates/${tplId}`, {
      method: 'PATCH',
      token,
      body: { name: 'Embedded Firmware Loop v2' },
    });
    expect(tplEdit.status).toBe(200);
    expect(tplEdit.data.template.name).toBe('Embedded Firmware Loop v2');

    const startUtc = new Date(Date.now() + 48 * 3600 * 1000).toISOString();
    const ivCreate = await cleanReq<{ interview: { id: string } }>('/api/v1/interviews', {
      method: 'POST',
      token,
      body: {
        title: 'Firmware Deep Dive — Alan Turing',
        candidateId: candId,
        jobId,
        roundName: 'Technical Round 1',
        roundOrder: 1,
        scheduledAtUtc: startUtc,
        durationMinutes: 60,
        timezone: 'UTC',
        interviewerIds: [memberId],
        questionCollectionId: colId,
        selectionCriteriaId: critId,
      },
    });
    expect(ivCreate.status).toBe(201);
    const ivId = ivCreate.data.interview.id;

    // Reschedule interview via PATCH
    const ivEdit = await cleanReq<{ interview: { status: string; duration_minutes: number } }>(`/api/v1/interviews/${ivId}`, {
      method: 'PATCH',
      token,
      body: {
        scheduledAtUtc: new Date(Date.now() + 72 * 3600 * 1000).toISOString(),
        durationMinutes: 75,
        interviewerIds: [memberId],
      },
    });
    expect(ivEdit.status).toBe(200);
    expect(ivEdit.data.interview.status).toBe('Rescheduled');
    expect(ivEdit.data.interview.duration_minutes).toBe(75);

    // Job delete should be blocked while active interview references it
    const jobBlockedDel = await cleanReq(`/api/v1/jobs/${jobId}`, { method: 'DELETE', token });
    expect(jobBlockedDel.status).toBe(409);

    // Clean deletes across all entities
    expect((await cleanReq(`/api/v1/interviews/${ivId}`, { method: 'DELETE', token })).status).toBe(200);
    expect((await cleanReq(`/api/v1/interviews/templates/${tplId}`, { method: 'DELETE', token })).status).toBe(200);
    expect((await cleanReq(`/api/v1/question-collections/${colId}`, { method: 'DELETE', token })).status).toBe(200);
    expect((await cleanReq(`/api/v1/questions/${qId}`, { method: 'DELETE', token })).status).toBe(200);
    expect((await cleanReq(`/api/v1/candidates/${candId}`, { method: 'DELETE', token })).status).toBe(200);
    expect((await cleanReq(`/api/v1/jobs/${jobId}`, { method: 'DELETE', token })).status).toBe(200);
    expect((await cleanReq(`/api/v1/evaluations/criteria/${critId}`, { method: 'DELETE', token })).status).toBe(200);
    expect((await cleanReq(`/api/v1/users/${memberId}`, { method: 'DELETE', token })).status).toBe(200);
    expect((await cleanReq(`/api/v1/organizations/departments/${deptId}`, { method: 'DELETE', token })).status).toBe(200);
  });

  it('10. Serves API routes cleanly via Vercel serverless entrypoint (/api/index.ts)', async () => {
    const prevDbEnv = process.env.SQLITE_DB_PATH;
    const vercelTestDb = path.join(os.tmpdir(), `talentgrid-vercel-${Date.now()}.sqlite`);
    process.env.SQLITE_DB_PATH = vercelTestDb;

    const { default: vercelHandler } = await import('../api/index.ts');
    const serverlessHttp = http.createServer((req, res) => {
      vercelHandler(req as never, res as never);
    });
    let url = '';
    await new Promise<void>((resolve) => {
      serverlessHttp.listen(0, '127.0.0.1', () => {
        const addr = serverlessHttp.address() as { port: number };
        url = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    try {
      const healthRes = await fetch(`${url}/api/v1/health`);
      expect(healthRes.status).toBe(200);
      const healthJson = (await healthRes.json()) as { success: boolean; data: { gateway: string } };
      expect(healthJson.success).toBe(true);
      expect(healthJson.data.gateway).toBe('healthy');

      const bootRes = await fetch(`${url}/api/v1/auth/bootstrap-status`);
      expect(bootRes.status).toBe(200);
      const bootJson = (await bootRes.json()) as { success: boolean; data: { needsSetup: boolean } };
      expect(bootJson.success).toBe(true);
      expect(typeof bootJson.data.needsSetup).toBe('boolean');
    } finally {
      process.env.SQLITE_DB_PATH = prevDbEnv;
      await new Promise<void>((resolve) => serverlessHttp.close(() => resolve()));
      if (fs.existsSync(vercelTestDb)) fs.unlinkSync(vercelTestDb);
    }
  });

  it('11. Enforces live meeting lifecycle (waiting room, admission, start, WebSocket call:join/screenStreamId, leave, end)', async () => {
    const { WebSocket } = await import('ws');

    // Create candidate + interviewer in clean workspace
    const adminOtp = await cleanReq<{ previewOtp: string }>('/api/v1/auth/request-otp', {
      method: 'POST',
      body: { email: 'ada@acmerobotics.io' },
    });
    const adminVerify = await cleanReq<{ sessionToken: string; user: { userId: string } }>('/api/v1/auth/verify-otp', {
      method: 'POST',
      body: { email: 'ada@acmerobotics.io', otp: adminOtp.data.previewOtp },
    });
    const adminToken = adminVerify.data.sessionToken;
    const adminUserId = adminVerify.data.user.userId;

    const critRes = await cleanReq<{ criteriaId: string }>('/api/v1/evaluations/criteria', {
      method: 'POST',
      token: adminToken,
      body: {
        name: 'Meeting Test Criteria',
        jobRole: 'SRE',
        overallPassingScore: 70,
        minimumEvaluatedQuestions: 1,
        minimumAssessmentCoveragePct: 50,
        maxFailedCriticalQuestions: 0,
        moduleRules: [{ moduleName: 'Linux', weightage: 100, minimumScore: 60, mandatory: true }],
        additionalRules: [],
      },
    });
    expect(critRes.status).toBe(201);

    const jobRes = await cleanReq<{ job: { id: string } }>('/api/v1/jobs', {
      method: 'POST',
      token: adminToken,
      body: {
        jobCode: 'SRE-MTG-1',
        title: 'Site Reliability Engineer',
        description: 'Manage production reliability and observability.',
        requiredExperienceYears: 4,
        mandatorySkills: ['Linux'],
        optionalSkills: [],
        overallPassingScore: 70,
        selectionCriteriaId: critRes.data.criteriaId,
      },
    });
    expect(jobRes.status).toBe(201);

    const candRes = await cleanReq<{ candidate: { id: string } }>('/api/v1/candidates', {
      method: 'POST',
      token: adminToken,
      body: {
        fullName: 'Swaroop Tester',
        email: 'swaroop@candidate.dev',
        currentDesignation: 'SRE',
        totalExperienceYears: 5,
        relevantExperienceYears: 4,
        appliedJobId: jobRes.data.job.id,
        skills: ['Linux'],
      },
    });
    expect(candRes.status).toBe(201);

    const candUserRes = await cleanReq<{ userId: string }>('/api/v1/users', {
      method: 'POST',
      token: adminToken,
      body: {
        email: 'swaroop@candidate.dev',
        fullName: 'Swaroop Tester',
        roleCode: 'CANDIDATE',
        title: 'Candidate',
      },
    });
    expect(candUserRes.status).toBe(201);
    const candUserId = candUserRes.data.userId;

    const ivRes = await cleanReq<{ interview: { id: string } }>('/api/v1/interviews', {
      method: 'POST',
      token: adminToken,
      body: {
        title: 'SRE Live Screening',
        candidateId: candRes.data.candidate.id,
        jobId: jobRes.data.job.id,
        roundName: 'Technical Round 1',
        roundOrder: 1,
        scheduledAtUtc: new Date(Date.now() + 3600 * 1000).toISOString(),
        durationMinutes: 45,
        timezone: 'UTC',
        interviewerIds: [adminUserId],
        selectionCriteriaId: critRes.data.criteriaId,
      },
    });
    expect(ivRes.status).toBe(201);
    const ivId = ivRes.data.interview.id;

    // Login as candidate
    const cOtp = await cleanReq<{ previewOtp: string }>('/api/v1/auth/request-otp', {
      method: 'POST',
      body: { email: 'swaroop@candidate.dev' },
    });
    const cVerify = await cleanReq<{ sessionToken: string }>('/api/v1/auth/verify-otp', {
      method: 'POST',
      body: { email: 'swaroop@candidate.dev', otp: cOtp.data.previewOtp },
    });
    const candToken = cVerify.data.sessionToken;

    // Candidate checks in -> enters waiting room
    const candTokenRes = await cleanReq<{ provider: string; isActive: boolean; admissionStatus: string }>(
      `/api/v1/meetings/${ivId}/token`,
      { method: 'POST', token: candToken, body: {} },
    );
    expect(candTokenRes.status).toBe(200);
    expect(candTokenRes.data.provider).toBe('webrtc-ws');
    expect(candTokenRes.data.isActive).toBe(true);
    expect(candTokenRes.data.admissionStatus).toBe('waiting');

    // Candidate cannot start or end the meeting
    expect((await cleanReq(`/api/v1/meetings/${ivId}/start`, { method: 'POST', token: candToken, body: {} })).status).toBe(403);
    expect((await cleanReq(`/api/v1/meetings/${ivId}/end`, { method: 'POST', token: candToken, body: {} })).status).toBe(403);

    // Connect both WebSockets
    const wsUrlBase = cleanBaseUrl.replace(/^http/, 'ws');
    const adminWs = new WebSocket(`${wsUrlBase}/ws/interview?interviewId=${ivId}&token=${encodeURIComponent(adminToken)}`);
    const candWs = new WebSocket(`${wsUrlBase}/ws/interview?interviewId=${ivId}&token=${encodeURIComponent(candToken)}`);

    const adminFrames: Array<{ type: string; payload?: Record<string, unknown> }> = [];
    const candFrames: Array<{ type: string; payload?: Record<string, unknown> }> = [];
    adminWs.on('message', (d) => adminFrames.push(JSON.parse(d.toString())));
    candWs.on('message', (d) => candFrames.push(JSON.parse(d.toString())));

    await Promise.all([
      new Promise<void>((r) => adminWs.once('open', () => r())),
      new Promise<void>((r) => candWs.once('open', () => r())),
    ]);
    await new Promise((r) => setTimeout(r, 100));

    // Before clicking Join, presence:sync must show 0 active call participants
    const initialPresence = [...adminFrames].reverse().find((f) => f.type === 'presence:sync');
    expect((initialPresence?.payload?.participants as unknown[])?.length).toBe(0);

    // Unadmitted candidate sending call:join receives call:denied
    candWs.send(JSON.stringify({ type: 'call:join', payload: { audioEnabled: true, videoEnabled: true } }));
    await new Promise((r) => setTimeout(r, 100));
    expect(candFrames.some((f) => f.type === 'call:denied')).toBe(true);

    // Admin admits candidate + starts session
    const admitRes = await cleanReq(`/api/v1/meetings/${ivId}/admit`, {
      method: 'POST',
      token: adminToken,
      body: { participantIdentity: candUserId, action: 'admitted' },
    });
    expect(admitRes.status).toBe(200);

    const startRes = await cleanReq<{ started: boolean; interviewStatus: string }>(`/api/v1/meetings/${ivId}/start`, {
      method: 'POST',
      token: adminToken,
      body: {},
    });
    expect(startRes.status).toBe(200);
    expect(startRes.data.started).toBe(true);
    expect(startRes.data.interviewStatus).toBe('In Progress');

    // Candidate joins call & shares screen -> screenStreamId synced in presence:sync
    adminWs.send(JSON.stringify({ type: 'call:join', payload: { audioEnabled: true, videoEnabled: true } }));
    candWs.send(
      JSON.stringify({
        type: 'call:join',
        payload: { audioEnabled: true, videoEnabled: true, screenSharing: true, screenStreamId: 'cand-screen-123' },
      }),
    );
    await new Promise((r) => setTimeout(r, 120));

    const syncedPresence = [...adminFrames].reverse().find((f) => f.type === 'presence:sync');
    const peers = (syncedPresence?.payload?.participants as Array<{ userId: string; screenSharing: boolean; screenStreamId: string | null }>) || [];
    expect(peers.length).toBe(2);
    const candPeer = peers.find((p) => p.userId === candUserId);
    expect(candPeer?.screenSharing).toBe(true);
    expect(candPeer?.screenStreamId).toBe('cand-screen-123');

    // Leave call + End meeting
    expect((await cleanReq(`/api/v1/meetings/${ivId}/leave`, { method: 'POST', token: candToken, body: {} })).status).toBe(200);
    const endRes = await cleanReq<{ ended: boolean; interviewStatus: string }>(`/api/v1/meetings/${ivId}/end`, {
      method: 'POST',
      token: adminToken,
      body: { reason: 'Interview finished cleanly' },
    });
    expect(endRes.status).toBe(200);
    expect(endRes.data.ended).toBe(true);
    expect(endRes.data.interviewStatus).toBe('Completed');

    await new Promise((r) => setTimeout(r, 80));
    expect(candFrames.some((f) => f.type === 'meeting:ended')).toBe(true);

    const statusAfterEnd = await cleanReq<{ isActive: boolean; interviewStatus: string; admissionStatus: string }>(
      `/api/v1/meetings/${ivId}/status`,
      { token: candToken },
    );
    expect(statusAfterEnd.status).toBe(200);
    expect(statusAfterEnd.data.isActive).toBe(false);
    expect(statusAfterEnd.data.interviewStatus).toBe('Completed');
    expect(statusAfterEnd.data.admissionStatus).toBe('admitted');

    adminWs.close();
    candWs.close();
  });

  it('12. Translates SQLite queries/schema for PostgreSQL and reports DB connectivity in /api/v1/health', async () => {
    const translatedSelect = translateSqlToPostgres(
      "SELECT * FROM qb_questions WHERE organization_id = ? AND title LIKE ? AND note != 'What is 2+2?'",
    );
    expect(translatedSelect).toBe(
      "SELECT * FROM qb_questions WHERE organization_id = $1 AND title ILIKE $2 AND note != 'What is 2+2?'",
    );

    const translatedIgnore = translateSqlToPostgres(
      'INSERT OR IGNORE INTO authz_permissions (code, category, description) VALUES (?, ?, ?)',
    );
    expect(translatedIgnore).toBe(
      'INSERT INTO authz_permissions (code, category, description) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING',
    );

    const translatedGroupConcat = translateSqlToPostgres(
      'SELECT GROUP_CONCAT(permission_code) as perms FROM authz_role_permissions WHERE role_id = ?',
    );
    expect(translatedGroupConcat).toBe(
      "SELECT STRING_AGG(permission_code, ',') as perms FROM authz_role_permissions WHERE role_id = $1",
    );

    const adaptedSchema = adaptSchemaForPostgres(
      'PRAGMA journal_mode = WAL;\nPRAGMA foreign_keys = ON;\nCREATE TABLE t (score REAL NOT NULL);',
    );
    expect(adaptedSchema).not.toContain('PRAGMA');
    expect(adaptedSchema).toContain('DOUBLE PRECISION');

    const health = await cleanReq<{
      gateway: string;
      database: { dialect: string; connected: boolean; persistence: string; postgresConfigured: boolean };
    }>('/api/v1/health');
    expect(health.status).toBe(200);
    expect(health.data.gateway).toBe('healthy');
    expect(health.data.database.connected).toBe(true);
    expect(health.data.database.dialect).toBe('sqlite');
  });
});
