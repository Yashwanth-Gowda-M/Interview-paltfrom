import type { AppDatabase } from '../../database/runtime-db.ts';
import { SERVICE_CATALOG } from '../../packages/configuration/index.ts';
import { createServiceRouter, sendError, sendOk, type GatewayRequest } from '../../packages/api-client/service-kit.ts';
import { hasPermission } from '../../packages/security/index.ts';

function roundNullable(val: unknown): number | null {
  if (val === null || val === undefined) return null;
  const num = Number(val);
  return Number.isFinite(num) ? Number(num.toFixed(1)) : null;
}

export function createAnalyticsRouter(db: AppDatabase) {
  const router = createServiceRouter();
  const svc = 'analytics-service';

  router.get('/health', (_req, res) => {
    res.json({ service: svc, status: 'healthy', schema: 'analytics' });
  });

  router.get('/overview', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'analytics:read')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing analytics:read permission');
    }

    const orgId = ctx.organizationId;

    // HR Metrics
    const candStatsRaw = (await db.get<Record<string, unknown>>(
      `SELECT
         COUNT(*) as total_candidates,
         SUM(CASE WHEN final_hiring_status = 'Selected' THEN 1 ELSE 0 END) as selected_candidates,
         SUM(CASE WHEN final_hiring_status = 'Rejected' THEN 1 ELSE 0 END) as rejected_candidates,
         SUM(CASE WHEN final_hiring_status = 'Decision Pending' THEN 1 ELSE 0 END) as pending_decisions
       FROM cand_candidates WHERE organization_id = ? AND deleted_at IS NULL`,
      orgId,
    )) || {};
    const candStats = {
      total_candidates: Number(candStatsRaw.total_candidates ?? 0),
      selected_candidates: Number(candStatsRaw.selected_candidates ?? 0),
      rejected_candidates: Number(candStatsRaw.rejected_candidates ?? 0),
      pending_decisions: Number(candStatsRaw.pending_decisions ?? 0),
    };

    const interviewStatsRaw = (await db.get<Record<string, unknown>>(
      `SELECT
         COUNT(*) as total_interviews,
         SUM(CASE WHEN status IN ('Scheduled', 'Waiting', 'Rescheduled') THEN 1 ELSE 0 END) as scheduled_interviews,
         SUM(CASE WHEN status = 'In Progress' THEN 1 ELSE 0 END) as active_interviews,
         SUM(CASE WHEN status IN ('Completed', 'Decision Pending', 'Closed') THEN 1 ELSE 0 END) as completed_interviews,
         SUM(CASE WHEN status IN ('Evaluation Pending', 'Decision Pending') THEN 1 ELSE 0 END) as pending_evaluations
       FROM int_interviews WHERE organization_id = ?`,
      orgId,
    )) || {};
    const interviewStats = {
      total_interviews: Number(interviewStatsRaw.total_interviews ?? 0),
      scheduled_interviews: Number(interviewStatsRaw.scheduled_interviews ?? 0),
      active_interviews: Number(interviewStatsRaw.active_interviews ?? 0),
      completed_interviews: Number(interviewStatsRaw.completed_interviews ?? 0),
      pending_evaluations: Number(interviewStatsRaw.pending_evaluations ?? 0),
    };

    const jobBreakdownRaw = await db.all<Record<string, unknown>>(
      `SELECT j.title as job_title, j.job_code,
              COUNT(DISTINCT c.id) as candidate_count,
              COUNT(DISTINCT i.id) as interview_count,
              AVG(er.weighted_percentage) as avg_weighted_score
       FROM job_profiles j
       LEFT JOIN cand_candidates c ON c.applied_job_id = j.id AND c.deleted_at IS NULL
       LEFT JOIN int_interviews i ON i.job_id = j.id
       LEFT JOIN eval_interview_results er ON er.interview_id = i.id
       WHERE j.organization_id = ?
       GROUP BY j.id, j.title, j.job_code`,
      orgId,
    );
    const jobBreakdown = jobBreakdownRaw.map((row) => ({
      ...row,
      candidate_count: Number(row.candidate_count ?? 0),
      interview_count: Number(row.interview_count ?? 0),
      avg_weighted_score: roundNullable(row.avg_weighted_score),
    }));

    // Question Bank Analytics
    const qbModuleCoverageRaw = await db.all<Record<string, unknown>>(
      `SELECT module,
              COUNT(*) as question_count,
              SUM(interview_frequency) as total_asks,
              SUM(CASE WHEN is_critical = 1 THEN 1 ELSE 0 END) as critical_count
       FROM qb_questions WHERE organization_id = ? AND deleted_at IS NULL
       GROUP BY module ORDER BY question_count DESC`,
      orgId,
    );
    const qbModuleCoverage = qbModuleCoverageRaw.map((row) => ({
      ...row,
      question_count: Number(row.question_count ?? 0),
      total_asks: Number(row.total_asks ?? 0),
      critical_count: Number(row.critical_count ?? 0),
    }));

    const qbDifficultyDistRaw = await db.all<Record<string, unknown>>(
      `SELECT difficulty, COUNT(*) as count
       FROM qb_questions WHERE organization_id = ? AND deleted_at IS NULL
       GROUP BY difficulty`,
      orgId,
    );
    const qbDifficultyDist = qbDifficultyDistRaw.map((row) => ({
      ...row,
      count: Number(row.count ?? 0),
    }));

    const qbPerformanceRaw = await db.all<Record<string, unknown>>(
      `SELECT q.id, q.question_code, q.title, q.module, q.difficulty, q.interview_frequency,
              AVG(CASE WHEN e.max_marks > 0 THEN (e.awarded_marks / e.max_marks) * 100 END) as avg_score_pct,
              COUNT(e.id) as eval_count
       FROM qb_questions q
       LEFT JOIN qd_published_questions pq ON pq.source_question_id = q.id
       LEFT JOIN asm_question_evaluations e ON e.published_question_id = pq.id
       WHERE q.organization_id = ? AND q.deleted_at IS NULL
       GROUP BY q.id, q.question_code, q.title, q.module, q.difficulty, q.interview_frequency
       ORDER BY q.interview_frequency DESC LIMIT 12`,
      orgId,
    );
    const qbPerformance = qbPerformanceRaw.map((row) => ({
      ...row,
      interview_frequency: Number(row.interview_frequency ?? 0),
      eval_count: Number(row.eval_count ?? 0),
      avg_score_pct: roundNullable(row.avg_score_pct),
    }));

    // Super Admin global metrics (only populated when super admin)
    let superAdmin: Record<string, unknown> | null = null;
    if (ctx.isSuperAdmin) {
      const globalOrgs = (await db.get<Record<string, unknown>>(
        'SELECT COUNT(*) as total, SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) as active FROM org_organizations',
      )) || {};
      const globalUsers = (await db.get<{ total: number }>('SELECT COUNT(*) as total FROM identity_users')) || { total: 0 };
      const globalCands = (await db.get<{ total: number }>(
        'SELECT COUNT(*) as total FROM cand_candidates WHERE deleted_at IS NULL',
      )) || { total: 0 };
      const globalInts = (await db.get<Record<string, unknown>>(
        `SELECT COUNT(*) as total,
                SUM(CASE WHEN status = 'In Progress' THEN 1 ELSE 0 END) as active,
                SUM(CASE WHEN status IN ('Completed', 'Decision Pending', 'Closed') THEN 1 ELSE 0 END) as completed
         FROM int_interviews`,
      )) || {};
      const securityErrors = (await db.get<{ total: number }>('SELECT COUNT(*) as total FROM audit_security_events')) || { total: 0 };

      superAdmin = {
        totalOrganizations: Number(globalOrgs.total ?? 0),
        activeOrganizations: Number(globalOrgs.active ?? 0),
        totalUsers: Number(globalUsers.total ?? 0),
        totalCandidates: Number(globalCands.total ?? 0),
        totalInterviews: Number(globalInts.total ?? 0),
        activeInterviews: Number(globalInts.active ?? 0),
        completedInterviews: Number(globalInts.completed ?? 0),
        securityEventsCount: Number(securityErrors.total ?? 0),
        services: SERVICE_CATALOG.map((s) => ({ ...s, status: 'healthy' })),
      };
    }

    const totalDecided = candStats.selected_candidates + candStats.rejected_candidates;
    const conversionRate = totalDecided > 0 ? Number(((candStats.selected_candidates / totalDecided) * 100).toFixed(1)) : 0;

    return sendOk(res, req, svc, {
      hr: { ...candStats, ...interviewStats, conversionRate },
      jobBreakdown,
      questionBank: {
        moduleCoverage: qbModuleCoverage,
        difficultyDistribution: qbDifficultyDist,
        questionPerformance: qbPerformance,
      },
      superAdmin,
    });
  });

  return router;
}
