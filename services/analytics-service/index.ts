import express from 'express';
import type { DatabaseSync } from 'node:sqlite';
import { SERVICE_CATALOG } from '../../packages/configuration/index.ts';
import { sendError, sendOk, type GatewayRequest } from '../../packages/api-client/service-kit.ts';
import { hasPermission } from '../../packages/security/index.ts';

export function createAnalyticsRouter(db: DatabaseSync) {
  const router = express.Router();
  const svc = 'analytics-service';

  router.get('/health', (_req, res) => {
    res.json({ service: svc, status: 'healthy', schema: 'analytics' });
  });

  router.get('/overview', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'analytics:read')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing analytics:read permission');
    }

    const orgId = ctx.organizationId;

    // HR Metrics
    const candStats = db
      .prepare(
        `SELECT
           COUNT(*) as total_candidates,
           SUM(CASE WHEN final_hiring_status = 'Selected' THEN 1 ELSE 0 END) as selected_candidates,
           SUM(CASE WHEN final_hiring_status = 'Rejected' THEN 1 ELSE 0 END) as rejected_candidates,
           SUM(CASE WHEN final_hiring_status = 'Decision Pending' THEN 1 ELSE 0 END) as pending_decisions
         FROM cand_candidates WHERE organization_id = ? AND deleted_at IS NULL`,
      )
      .get(orgId) as Record<string, number>;

    const interviewStats = db
      .prepare(
        `SELECT
           COUNT(*) as total_interviews,
           SUM(CASE WHEN status IN ('Scheduled', 'Waiting', 'Rescheduled') THEN 1 ELSE 0 END) as scheduled_interviews,
           SUM(CASE WHEN status = 'In Progress' THEN 1 ELSE 0 END) as active_interviews,
           SUM(CASE WHEN status IN ('Completed', 'Decision Pending', 'Closed') THEN 1 ELSE 0 END) as completed_interviews,
           SUM(CASE WHEN status IN ('Evaluation Pending', 'Decision Pending') THEN 1 ELSE 0 END) as pending_evaluations
         FROM int_interviews WHERE organization_id = ?`,
      )
      .get(orgId) as Record<string, number>;

    const jobBreakdown = db
      .prepare(
        `SELECT j.title as job_title, j.job_code,
                COUNT(DISTINCT c.id) as candidate_count,
                COUNT(DISTINCT i.id) as interview_count,
                ROUND(AVG(er.weighted_percentage), 1) as avg_weighted_score
         FROM job_profiles j
         LEFT JOIN cand_candidates c ON c.applied_job_id = j.id AND c.deleted_at IS NULL
         LEFT JOIN int_interviews i ON i.job_id = j.id
         LEFT JOIN eval_interview_results er ON er.interview_id = i.id
         WHERE j.organization_id = ?
         GROUP BY j.id`,
      )
      .all(orgId);

    // Question Bank Analytics
    const qbModuleCoverage = db
      .prepare(
        `SELECT module,
                COUNT(*) as question_count,
                SUM(interview_frequency) as total_asks,
                SUM(CASE WHEN is_critical = 1 THEN 1 ELSE 0 END) as critical_count
         FROM qb_questions WHERE organization_id = ? AND deleted_at IS NULL
         GROUP BY module ORDER BY question_count DESC`,
      )
      .all(orgId);

    const qbDifficultyDist = db
      .prepare(
        `SELECT difficulty, COUNT(*) as count
         FROM qb_questions WHERE organization_id = ? AND deleted_at IS NULL
         GROUP BY difficulty`,
      )
      .all(orgId);

    const qbPerformance = db
      .prepare(
        `SELECT q.id, q.question_code, q.title, q.module, q.difficulty, q.interview_frequency,
                ROUND(AVG(CASE WHEN e.max_marks > 0 THEN (e.awarded_marks / e.max_marks) * 100 END), 1) as avg_score_pct,
                COUNT(e.id) as eval_count
         FROM qb_questions q
         LEFT JOIN qd_published_questions pq ON pq.source_question_id = q.id
         LEFT JOIN asm_question_evaluations e ON e.published_question_id = pq.id
         WHERE q.organization_id = ? AND q.deleted_at IS NULL
         GROUP BY q.id
         ORDER BY q.interview_frequency DESC LIMIT 12`,
      )
      .all(orgId);

    // Super Admin global metrics (only populated when super admin)
    let superAdmin: Record<string, unknown> | null = null;
    if (ctx.isSuperAdmin) {
      const globalOrgs = db.prepare('SELECT COUNT(*) as total, SUM(CASE WHEN is_active = 1 THEN 1 ELSE 0 END) as active FROM org_organizations').get() as Record<string, number>;
      const globalUsers = db.prepare('SELECT COUNT(*) as total FROM identity_users').get() as { total: number };
      const globalCands = db.prepare('SELECT COUNT(*) as total FROM cand_candidates WHERE deleted_at IS NULL').get() as { total: number };
      const globalInts = db
        .prepare(
          `SELECT COUNT(*) as total,
                  SUM(CASE WHEN status = 'In Progress' THEN 1 ELSE 0 END) as active,
                  SUM(CASE WHEN status IN ('Completed', 'Decision Pending', 'Closed') THEN 1 ELSE 0 END) as completed
           FROM int_interviews`,
        )
        .get() as Record<string, number>;
      const securityErrors = db.prepare('SELECT COUNT(*) as total FROM audit_security_events').get() as { total: number };

      superAdmin = {
        totalOrganizations: globalOrgs.total,
        activeOrganizations: globalOrgs.active,
        totalUsers: globalUsers.total,
        totalCandidates: globalCands.total,
        totalInterviews: globalInts.total,
        activeInterviews: globalInts.active,
        completedInterviews: globalInts.completed,
        securityEventsCount: securityErrors.total,
        services: SERVICE_CATALOG.map((s) => ({ ...s, status: 'healthy' })),
      };
    }

    const totalDecided = (candStats.selected_candidates || 0) + (candStats.rejected_candidates || 0);
    const conversionRate = totalDecided > 0 ? Number((((candStats.selected_candidates || 0) / totalDecided) * 100).toFixed(1)) : 0;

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
