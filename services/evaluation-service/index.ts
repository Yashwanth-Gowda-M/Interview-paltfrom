import crypto from 'node:crypto';
import express from 'express';
import type { DatabaseSync } from 'node:sqlite';
import {
  CreateSelectionCriteriaSchema,
  HiringDecisionSchema,
} from '../../packages/validation/index.ts';
import {
  appendAuditLog,
  computeGrade,
  getOrgGradingScale,
  sendError,
  sendOk,
  writeOutboxEvent,
  type GatewayRequest,
} from '../../packages/api-client/service-kit.ts';
import { hasPermission } from '../../packages/security/index.ts';
import {
  EvaluationResultStatus,
  HiringDecisionStatus,
  RoleCode,
  type RuleEvaluationTrace,
  type SelectionModuleRule,
  type SelectionRuleDefinition,
} from '../../packages/shared-types/index.ts';
import { dispatchTransactionalEmail } from '../notification-service/index.ts';

export function evaluateDeterministicCriteria(params: {
  publishedQuestions: Array<{
    id: string;
    module: string;
    topic: string;
    max_marks: number;
    is_mandatory: number;
    is_critical: number;
    status: string;
  }>;
  evaluations: Array<{
    published_question_id: string;
    interviewer_id: string;
    outcome_type: string;
    awarded_marks: number;
    max_marks: number;
    communication: number;
    practical_knowledge: number;
    technical_accuracy: number;
  }>;
  panelWeights: Record<string, number>;
  aggregationMode: string;
  criteria: {
    id: string;
    current_version: number;
    overall_passing_score: number;
    minimum_evaluated_questions: number;
    minimum_assessment_coverage_pct: number;
    max_failed_critical_questions: number;
    skipped_denominator_policy: string;
  };
  moduleRules: SelectionModuleRule[];
  additionalRules: SelectionRuleDefinition[];
  gradingScale: ReturnType<typeof getOrgGradingScale>;
}) {
  const { publishedQuestions, evaluations, panelWeights, aggregationMode, criteria, moduleRules, additionalRules, gradingScale } = params;

  // Group evaluations per published question across interviewers according to aggregationMode
  const evalsByPq = new Map<string, typeof evaluations>();
  for (const ev of evaluations) {
    const arr = evalsByPq.get(ev.published_question_id) || [];
    arr.push(ev);
    evalsByPq.set(ev.published_question_id, arr);
  }

  let totalAwarded = 0;
  let totalEligibleMax = 0;
  let answeredCount = 0;
  let skippedCount = 0;
  let withdrawnCount = 0;
  let evaluatedCount = 0;
  let failedCriticalCount = 0;

  let commSum = 0;
  let techSum = 0;
  let pracSum = 0;
  let dimCount = 0;

  const moduleStats = new Map<string, { awarded: number; eligibleMax: number }>();

  for (const pq of publishedQuestions) {
    if (pq.status === 'Withdrawn') {
      withdrawnCount++;
      continue;
    }
    if (pq.status === 'Skipped') {
      skippedCount++;
    }
    if (pq.status === 'Answered' || pq.status === 'Evaluated') {
      answeredCount++;
    }

    const qEvals = evalsByPq.get(pq.id) || [];
    const activeEvals = qEvals.filter((e) => e.outcome_type !== 'Withdrawn' && e.outcome_type !== 'Awaiting Evaluation');

    if (activeEvals.length === 0) {
      if (pq.status === 'Skipped' && criteria.skipped_denominator_policy === 'include_in_denominator') {
        totalEligibleMax += pq.max_marks;
        const m = moduleStats.get(pq.module) || { awarded: 0, eligibleMax: 0 };
        m.eligibleMax += pq.max_marks;
        moduleStats.set(pq.module, m);
      }
      continue;
    }

    evaluatedCount++;

    // Aggregate across multiple interviewers
    let aggAwarded = 0;
    if (aggregationMode === 'weighted') {
      let wSum = 0;
      let wVal = 0;
      for (const e of activeEvals) {
        const w = panelWeights[e.interviewer_id] || 1;
        wSum += w;
        wVal += e.awarded_marks * w;
      }
      aggAwarded = wSum > 0 ? wVal / wSum : 0;
    } else {
      aggAwarded = activeEvals.reduce((s, e) => s + e.awarded_marks, 0) / activeEvals.length;
    }

    const qPct = pq.max_marks > 0 ? (aggAwarded / pq.max_marks) * 100 : 0;
    if (pq.is_critical && qPct < 50) {
      failedCriticalCount++;
    }

    totalAwarded += aggAwarded;
    totalEligibleMax += pq.max_marks;

    const m = moduleStats.get(pq.module) || { awarded: 0, eligibleMax: 0 };
    m.awarded += aggAwarded;
    m.eligibleMax += pq.max_marks;
    moduleStats.set(pq.module, m);

    for (const e of activeEvals) {
      commSum += e.communication * 10;
      techSum += e.technical_accuracy * 10;
      pracSum += e.practical_knowledge * 10;
      dimCount++;
    }
  }

  const eligibleQuestionsCount = publishedQuestions.filter((p) => p.status !== 'Withdrawn').length;
  const coveragePct = eligibleQuestionsCount > 0 ? Number(((evaluatedCount / eligibleQuestionsCount) * 100).toFixed(2)) : 0;
  const overallPercentage = totalEligibleMax > 0 ? Number(((totalAwarded / totalEligibleMax) * 100).toFixed(2)) : 0;

  // Never silently redistribute missing module weightage: missing modules score 0%
  const moduleBreakdown = moduleRules.map((mr) => {
    const stat = moduleStats.get(mr.moduleName) || { awarded: 0, eligibleMax: 0 };
    const pct = stat.eligibleMax > 0 ? Number(((stat.awarded / stat.eligibleMax) * 100).toFixed(2)) : 0;
    return {
      moduleName: mr.moduleName,
      weightage: mr.weightage,
      minimumScore: mr.minimumScore,
      mandatory: mr.mandatory,
      awarded: Number(stat.awarded.toFixed(2)),
      max: stat.eligibleMax,
      percentage: pct,
      hasEvaluatedData: stat.eligibleMax > 0,
      passed: stat.eligibleMax > 0 && pct >= mr.minimumScore,
    };
  });

  const weightedPercentage = Number(
    moduleBreakdown.reduce((sum, m) => sum + (m.percentage * m.weightage) / 100, 0).toFixed(2),
  );

  const avgComm = dimCount > 0 ? Number((commSum / dimCount).toFixed(2)) : 0;
  const avgTech = dimCount > 0 ? Number((techSum / dimCount).toFixed(2)) : 0;
  const avgPrac = dimCount > 0 ? Number((pracSum / dimCount).toFixed(2)) : 0;

  const ruleTraces: RuleEvaluationTrace[] = [];

  // Module rules
  for (const mb of moduleBreakdown) {
    if (mb.mandatory || mb.hasEvaluatedData) {
      ruleTraces.push({
        ruleId: `mod_${mb.moduleName}`,
        ruleType: 'MIN_MODULE_SCORE',
        label: `${mb.mandatory ? 'Mandatory ' : ''}${mb.moduleName} Module >= ${mb.minimumScore}%`,
        target: mb.moduleName,
        logicalGroup: 'AND',
        requiredValue: `${mb.minimumScore}%`,
        actualValue: mb.hasEvaluatedData ? `${mb.percentage}%` : 'No evaluated questions',
        passed: mb.passed,
        reason: mb.passed ? undefined : `${mb.moduleName} score (${mb.percentage}%) is below required ${mb.minimumScore}%`,
      });
    }
  }

  // Additional deterministic rules (with AND / OR support)
  const orGroups = new Map<string, RuleEvaluationTrace[]>();

  for (const rule of additionalRules) {
    let actualNum = 0;
    let actualStr = '';
    if (rule.ruleType === 'MIN_OVERALL_SCORE') {
      actualNum = weightedPercentage;
      actualStr = `${weightedPercentage}%`;
    } else if (rule.ruleType === 'MIN_MODULE_SCORE' && rule.target) {
      const mod = moduleBreakdown.find((m) => m.moduleName === rule.target);
      actualNum = mod?.percentage ?? 0;
      actualStr = `${actualNum}%`;
    } else if (rule.ruleType === 'MIN_EVALUATED_QUESTIONS') {
      actualNum = evaluatedCount;
      actualStr = String(evaluatedCount);
    } else if (rule.ruleType === 'MIN_ASSESSMENT_COVERAGE') {
      actualNum = coveragePct;
      actualStr = `${coveragePct}%`;
    } else if (rule.ruleType === 'MAX_FAILED_CRITICAL_QUESTIONS') {
      actualNum = failedCriticalCount;
      actualStr = String(failedCriticalCount);
    } else if (rule.ruleType === 'MIN_COMMUNICATION_SCORE') {
      actualNum = avgComm;
      actualStr = `${avgComm}%`;
    } else if (rule.ruleType === 'MIN_TECHNICAL_SCORE') {
      actualNum = avgTech;
      actualStr = `${avgTech}%`;
    } else if (rule.ruleType === 'MIN_PRACTICAL_SCORE') {
      actualNum = avgPrac;
      actualStr = `${avgPrac}%`;
    }

    const reqNum = Number(rule.requiredValue);
    let passed = false;
    if (rule.operator === '>=') passed = actualNum >= reqNum;
    else if (rule.operator === '<=') passed = actualNum <= reqNum;
    else if (rule.operator === '==') passed = actualNum === reqNum;

    const trace: RuleEvaluationTrace = {
      ruleId: rule.id,
      ruleType: rule.ruleType,
      label: rule.label,
      target: rule.target,
      logicalGroup: rule.logicalGroup,
      requiredValue: `${rule.operator} ${rule.requiredValue}`,
      actualValue: actualStr,
      passed,
      reason: passed ? undefined : `${rule.label} failed (actual ${actualStr})`,
    };

    if (rule.logicalGroup === 'OR') {
      const gid = rule.orGroupId || 'default_or';
      const list = orGroups.get(gid) || [];
      list.push(trace);
      orGroups.set(gid, list);
    } else {
      ruleTraces.push(trace);
    }
  }

  let orGroupsPassed = true;
  for (const [, traces] of orGroups.entries()) {
    const anyPassed = traces.some((t) => t.passed);
    if (!anyPassed) orGroupsPassed = false;
    ruleTraces.push(...traces);
  }

  // Coverage / Insufficient Assessment check BEFORE declaring pass/fail
  const insufficientCoverage =
    evaluatedCount < criteria.minimum_evaluated_questions ||
    coveragePct < criteria.minimum_assessment_coverage_pct;

  let eligibilityStatus: EvaluationResultStatus;
  if (evaluatedCount === 0) {
    eligibilityStatus = EvaluationResultStatus.EVALUATION_PENDING;
  } else if (insufficientCoverage) {
    eligibilityStatus = EvaluationResultStatus.INSUFFICIENT_ASSESSMENT;
  } else {
    const andRulesPassed = ruleTraces.filter((t) => t.logicalGroup === 'AND').every((t) => t.passed);
    const overallPassed = weightedPercentage >= criteria.overall_passing_score;
    eligibilityStatus =
      andRulesPassed && orGroupsPassed && overallPassed
        ? EvaluationResultStatus.CLEARED
        : EvaluationResultStatus.NOT_CLEARED;
  }

  const grade = computeGrade(weightedPercentage, gradingScale);

  return {
    eligibilityStatus,
    overallPercentage,
    weightedPercentage,
    grade,
    moduleBreakdown,
    ruleTraces,
    coverage: {
      published: publishedQuestions.length,
      answered: answeredCount,
      skipped: skippedCount,
      withdrawn: withdrawnCount,
      evaluated: evaluatedCount,
      coveragePct,
      failedCriticalCount,
    },
  };
}

export function createEvaluationRouter(db: DatabaseSync) {
  const router = express.Router();
  const svc = 'evaluation-service';

  router.get('/health', (_req, res) => {
    res.json({ service: svc, status: 'healthy', schema: 'evaluation' });
  });

  // List Selection Criteria
  router.get('/criteria', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'criteria:read')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing criteria:read permission');
    }

    const criteria = db
      .prepare(
        `SELECT sc.*, sr.module_rules_json, sr.additional_rules_json
         FROM eval_selection_criteria sc
         JOIN eval_selection_rules sr ON sr.criteria_id = sc.id AND sr.version = sc.current_version
         WHERE sc.organization_id = ?
         ORDER BY sc.updated_at DESC`,
      )
      .all(ctx.organizationId);

    return sendOk(res, req, svc, { criteria });
  });

  // Create Selection Criteria (validates module weightages sum to 100%)
  router.post('/criteria', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'criteria:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing criteria:write permission');
    }

    const parsed = CreateSelectionCriteriaSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'Invalid selection criteria', parsed.error.flatten());
    }

    const d = parsed.data;
    const totalWeight = d.moduleRules.reduce((s, m) => s + m.weightage, 0);
    if (Math.abs(totalWeight - 100) > 0.01) {
      return sendError(
        res,
        req,
        svc,
        400,
        'INVALID_WEIGHTAGE_SUM',
        `Configured module weightages must total 100% (currently ${totalWeight}%).`,
      );
    }

    const id = `crit_${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO eval_selection_criteria (
        id, organization_id, name, job_role, overall_passing_score, minimum_evaluated_questions,
        minimum_assessment_coverage_pct, max_failed_critical_questions, skipped_denominator_policy,
        current_version, created_by, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)
    `).run(
      id,
      ctx.organizationId,
      d.name,
      d.jobRole,
      d.overallPassingScore,
      d.minimumEvaluatedQuestions,
      d.minimumAssessmentCoveragePct,
      d.maxFailedCriticalQuestions,
      d.skippedDenominatorPolicy,
      ctx.userId,
      now,
      now,
    );

    db.prepare(`
      INSERT INTO eval_selection_rules (id, criteria_id, version, module_rules_json, additional_rules_json)
      VALUES (?, ?, 1, ?, ?)
    `).run(`rul_${crypto.randomUUID().slice(0, 8)}`, id, JSON.stringify(d.moduleRules), JSON.stringify(d.additionalRules));

    db.prepare(`
      INSERT INTO eval_criteria_versions (id, criteria_id, version, snapshot_json, created_by, created_at)
      VALUES (?, ?, 1, ?, ?, ?)
    `).run(`cver_${crypto.randomUUID().slice(0, 8)}`, id, JSON.stringify(d), ctx.userId, now);

    appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'selection_criteria.created',
      resourceType: 'selection_criteria',
      resourceId: id,
      correlationId: req.correlationId || 'cor_unknown',
      metadata: { name: d.name, overallPassingScore: d.overallPassingScore },
    });

    return sendOk(res, req, svc, { criteriaId: id }, undefined, 201);
  });

  // Update Selection Criteria (creates new version and validates 100% module weightages)
  router.patch('/criteria/:id', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'criteria:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing criteria:write permission');
    }

    const existing = db
      .prepare('SELECT * FROM eval_selection_criteria WHERE id = ? AND organization_id = ?')
      .get(req.params.id, ctx.organizationId) as { id: string; current_version: number } | undefined;
    if (!existing) {
      return sendError(res, req, svc, 404, 'NOT_FOUND', 'Selection criteria not found');
    }

    const parsed = CreateSelectionCriteriaSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'Invalid selection criteria', parsed.error.flatten());
    }

    const d = parsed.data;
    const totalWeight = d.moduleRules.reduce((s, m) => s + m.weightage, 0);
    if (Math.abs(totalWeight - 100) > 0.01) {
      return sendError(
        res,
        req,
        svc,
        400,
        'INVALID_WEIGHTAGE_SUM',
        `Configured module weightages must total 100% (currently ${totalWeight}%).`,
      );
    }

    const nextVersion = Number(existing.current_version || 1) + 1;
    const now = new Date().toISOString();

    db.prepare(`
      UPDATE eval_selection_criteria SET
        name = ?,
        job_role = ?,
        overall_passing_score = ?,
        minimum_evaluated_questions = ?,
        minimum_assessment_coverage_pct = ?,
        max_failed_critical_questions = ?,
        skipped_denominator_policy = ?,
        current_version = ?,
        updated_at = ?
      WHERE id = ? AND organization_id = ?
    `).run(
      d.name,
      d.jobRole,
      d.overallPassingScore,
      d.minimumEvaluatedQuestions,
      d.minimumAssessmentCoveragePct,
      d.maxFailedCriticalQuestions,
      d.skippedDenominatorPolicy,
      nextVersion,
      now,
      existing.id,
      ctx.organizationId,
    );

    db.prepare(`
      INSERT INTO eval_selection_rules (id, criteria_id, version, module_rules_json, additional_rules_json)
      VALUES (?, ?, ?, ?, ?)
    `).run(`rul_${crypto.randomUUID().slice(0, 8)}`, existing.id, nextVersion, JSON.stringify(d.moduleRules), JSON.stringify(d.additionalRules));

    db.prepare(`
      INSERT INTO eval_criteria_versions (id, criteria_id, version, snapshot_json, created_by, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(`cver_${crypto.randomUUID().slice(0, 8)}`, existing.id, nextVersion, JSON.stringify(d), ctx.userId, now);

    appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'selection_criteria.updated',
      resourceType: 'selection_criteria',
      resourceId: existing.id,
      correlationId: req.correlationId || 'cor_unknown',
      metadata: { name: d.name, version: nextVersion },
    });

    return sendOk(res, req, svc, { criteriaId: existing.id, version: nextVersion });
  });

  // Delete Selection Criteria
  router.delete('/criteria/:id', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'criteria:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing criteria:write permission');
    }

    const existing = db
      .prepare('SELECT id, name FROM eval_selection_criteria WHERE id = ? AND organization_id = ?')
      .get(req.params.id, ctx.organizationId) as { id: string; name: string } | undefined;
    if (!existing) {
      return sendError(res, req, svc, 404, 'NOT_FOUND', 'Selection criteria not found');
    }

    db.prepare('UPDATE job_profiles SET selection_criteria_id = NULL WHERE selection_criteria_id = ? AND organization_id = ?').run(
      existing.id,
      ctx.organizationId,
    );
    db.prepare('UPDATE int_interviews SET selection_criteria_id = NULL WHERE selection_criteria_id = ? AND organization_id = ?').run(
      existing.id,
      ctx.organizationId,
    );
    db.prepare('DELETE FROM eval_selection_rules WHERE criteria_id = ?').run(existing.id);
    db.prepare('DELETE FROM eval_criteria_versions WHERE criteria_id = ?').run(existing.id);
    db.prepare('DELETE FROM eval_selection_criteria WHERE id = ? AND organization_id = ?').run(existing.id, ctx.organizationId);

    appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'selection_criteria.deleted',
      resourceType: 'selection_criteria',
      resourceId: existing.id,
      correlationId: req.correlationId || 'cor_unknown',
      metadata: { name: existing.name },
    });

    return sendOk(res, req, svc, { deleted: true, id: existing.id });
  });

  // Run deterministic Selection Criteria Engine on an interview
  router.post('/:interviewId/run', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'evaluation:run') && !hasPermission(ctx.permissions, 'assessment:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Unauthorized to run selection evaluation');
    }

    const interview = db
      .prepare('SELECT * FROM int_interviews WHERE id = ? AND organization_id = ?')
      .get(req.params.interviewId, ctx.organizationId) as Record<string, unknown> | undefined;
    if (!interview) return sendError(res, req, svc, 404, 'NOT_FOUND', 'Interview not found');

    const criteriaId = String((req.body as { criteriaId?: string })?.criteriaId || interview.selection_criteria_id || '');
    const criteria = db
      .prepare('SELECT * FROM eval_selection_criteria WHERE id = ? AND organization_id = ?')
      .get(criteriaId, ctx.organizationId) as
      | {
          id: string;
          current_version: number;
          overall_passing_score: number;
          minimum_evaluated_questions: number;
          minimum_assessment_coverage_pct: number;
          max_failed_critical_questions: number;
          skipped_denominator_policy: string;
        }
      | undefined;

    if (!criteria) {
      return sendError(res, req, svc, 400, 'CRITERIA_REQUIRED', 'Selection criteria must be configured before evaluating.');
    }

    const rulesRow = db
      .prepare('SELECT module_rules_json, additional_rules_json FROM eval_selection_rules WHERE criteria_id = ? AND version = ?')
      .get(criteria.id, criteria.current_version) as { module_rules_json: string; additional_rules_json: string };

    const publishedQuestions = db
      .prepare('SELECT id, module, topic, max_marks, is_mandatory, is_critical, status FROM qd_published_questions WHERE interview_id = ?')
      .all(String(interview.id)) as Array<{
      id: string;
      module: string;
      topic: string;
      max_marks: number;
      is_mandatory: number;
      is_critical: number;
      status: string;
    }>;

    const evaluations = db
      .prepare(
        `SELECT published_question_id, interviewer_id, outcome_type, awarded_marks, max_marks,
                communication, practical_knowledge, technical_accuracy
         FROM asm_question_evaluations WHERE interview_id = ?`,
      )
      .all(String(interview.id)) as Array<{
      published_question_id: string;
      interviewer_id: string;
      outcome_type: string;
      awarded_marks: number;
      max_marks: number;
      communication: number;
      practical_knowledge: number;
      technical_accuracy: number;
    }>;

    const panelRows = db
      .prepare('SELECT user_id, weightage FROM int_panels WHERE interview_id = ?')
      .all(String(interview.id)) as Array<{ user_id: string; weightage: number }>;
    const panelWeights = Object.fromEntries(panelRows.map((p) => [p.user_id, p.weightage]));

    const result = evaluateDeterministicCriteria({
      publishedQuestions,
      evaluations,
      panelWeights,
      aggregationMode: String(interview.aggregation_mode || 'average'),
      criteria,
      moduleRules: JSON.parse(rulesRow.module_rules_json) as SelectionModuleRule[],
      additionalRules: JSON.parse(rulesRow.additional_rules_json) as SelectionRuleDefinition[],
      gradingScale: getOrgGradingScale(db, ctx.organizationId),
    });

    const resultId = `res_${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();

    db.prepare(`
      INSERT INTO eval_interview_results (
        id, organization_id, interview_id, criteria_id, criteria_version, eligibility_status,
        overall_percentage, weighted_percentage, grade, module_breakdown_json, rule_results_json,
        coverage_json, evaluated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(interview_id) DO UPDATE SET
        criteria_id = excluded.criteria_id,
        criteria_version = excluded.criteria_version,
        eligibility_status = excluded.eligibility_status,
        overall_percentage = excluded.overall_percentage,
        weighted_percentage = excluded.weighted_percentage,
        grade = excluded.grade,
        module_breakdown_json = excluded.module_breakdown_json,
        rule_results_json = excluded.rule_results_json,
        coverage_json = excluded.coverage_json,
        evaluated_at = excluded.evaluated_at
    `).run(
      resultId,
      ctx.organizationId,
      String(interview.id),
      criteria.id,
      criteria.current_version,
      result.eligibilityStatus,
      result.overallPercentage,
      result.weightedPercentage,
      result.grade,
      JSON.stringify(result.moduleBreakdown),
      JSON.stringify(result.ruleTraces),
      JSON.stringify(result.coverage),
      now,
    );

    db.prepare("UPDATE int_interviews SET status = 'Decision Pending', updated_at = ? WHERE id = ? AND status IN ('Completed', 'Evaluation Pending', 'In Progress')").run(
      now,
      String(interview.id),
    );

    appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'evaluation.automated_eligibility_computed',
      resourceType: 'interview_result',
      resourceId: String(interview.id),
      correlationId: req.correlationId || 'cor_unknown',
      metadata: { status: result.eligibilityStatus, weightedPercentage: result.weightedPercentage, criteriaVersion: criteria.current_version },
    });

    writeOutboxEvent(db, {
      eventName: 'evaluation.completed',
      organizationId: ctx.organizationId,
      correlationId: req.correlationId || 'cor_unknown',
      producerService: svc,
      payload: { interviewId: interview.id, eligibilityStatus: result.eligibilityStatus },
    });

    return sendOk(res, req, svc, { result });
  });

  // Hiring Manager Final Decision (with mandatory justification when overriding automated eligibility)
  router.get('/decisions', (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (!hasPermission(ctx.permissions, 'scorecard:read')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing scorecard:read permission');
    }

    const items = db
      .prepare(
        `SELECT i.id as interview_id, i.interview_code, i.title, i.round_name, i.status as interview_status,
                c.id as candidate_id, c.full_name as candidate_name, c.email as candidate_email,
                j.title as job_title,
                er.eligibility_status, er.overall_percentage, er.weighted_percentage, er.grade,
                er.module_breakdown_json, er.rule_results_json, er.coverage_json,
                hd.decision, hd.is_override, hd.override_reason, hd.remarks as decision_remarks, hd.decided_at
         FROM int_interviews i
         JOIN cand_candidates c ON c.id = i.candidate_id
         JOIN job_profiles j ON j.id = i.job_id
         LEFT JOIN eval_interview_results er ON er.interview_id = i.id
         LEFT JOIN eval_hiring_decisions hd ON hd.interview_id = i.id
         WHERE i.organization_id = ?
         ORDER BY i.scheduled_at_utc DESC`,
      )
      .all(ctx.organizationId);

    return sendOk(res, req, svc, { items });
  });

  router.post('/:interviewId/decision', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (ctx.roleCode === RoleCode.CANDIDATE || !hasPermission(ctx.permissions, 'decision:write')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Missing decision:write permission');
    }

    const parsed = HiringDecisionSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'Invalid hiring decision payload', parsed.error.flatten());
    }

    const interview = db
      .prepare(
        `SELECT i.*, c.email as candidate_email, c.full_name as candidate_name, j.title as job_title
         FROM int_interviews i
         JOIN cand_candidates c ON c.id = i.candidate_id
         JOIN job_profiles j ON j.id = i.job_id
         WHERE i.id = ? AND i.organization_id = ?`,
      )
      .get(req.params.interviewId, ctx.organizationId) as Record<string, string> | undefined;

    if (!interview) return sendError(res, req, svc, 404, 'NOT_FOUND', 'Interview not found');

    const evalRes = db
      .prepare('SELECT eligibility_status FROM eval_interview_results WHERE interview_id = ?')
      .get(interview.id) as { eligibility_status: string } | undefined;

    const automatedStatus = evalRes?.eligibility_status || EvaluationResultStatus.EVALUATION_PENDING;
    const { decision, remarks, overrideReason, notifyCandidate } = parsed.data;

    const isOverride =
      (automatedStatus === EvaluationResultStatus.NOT_CLEARED && decision === HiringDecisionStatus.SELECTED) ||
      (automatedStatus === EvaluationResultStatus.CLEARED && decision === HiringDecisionStatus.REJECTED) ||
      (automatedStatus === EvaluationResultStatus.INSUFFICIENT_ASSESSMENT &&
        (decision === HiringDecisionStatus.SELECTED || decision === HiringDecisionStatus.REJECTED));

    if (isOverride && (!overrideReason || overrideReason.trim().length < 8)) {
      return sendError(
        res,
        req,
        svc,
        400,
        'OVERRIDE_JUSTIFICATION_REQUIRED',
        `Overriding automated eligibility (${automatedStatus}) with "${decision}" requires a mandatory written justification (min 8 chars).`,
      );
    }

    const now = new Date().toISOString();
    const decisionId = `dec_${crypto.randomUUID().slice(0, 8)}`;

    db.prepare(`
      INSERT INTO eval_hiring_decisions (
        id, organization_id, interview_id, candidate_id, automated_status, decision,
        is_override, override_reason, remarks, decided_by, decided_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(interview_id) DO UPDATE SET
        automated_status = excluded.automated_status,
        decision = excluded.decision,
        is_override = excluded.is_override,
        override_reason = excluded.override_reason,
        remarks = excluded.remarks,
        decided_by = excluded.decided_by,
        decided_at = excluded.decided_at
    `).run(
      decisionId,
      ctx.organizationId,
      interview.id,
      interview.candidate_id,
      automatedStatus,
      decision,
      isOverride ? 1 : 0,
      overrideReason || '',
      remarks,
      ctx.userId,
      now,
    );

    db.prepare("UPDATE int_interviews SET status = 'Closed', updated_at = ? WHERE id = ?").run(now, interview.id);
    db.prepare('UPDATE cand_candidates SET final_hiring_status = ?, updated_at = ? WHERE id = ?').run(
      decision,
      now,
      interview.candidate_id,
    );

    if (notifyCandidate) {
      // Never send confidential interviewer feedback to candidates
      await dispatchTransactionalEmail(db, {
        organizationId: ctx.organizationId,
        recipientEmail: interview.candidate_email,
        eventType: 'CANDIDATE_RESULT',
        subject: `Application Update: ${interview.job_title} at ${ctx.organizationName}`,
        bodyText: `Hello ${interview.candidate_name}, thank you for interviewing with ${ctx.organizationName} for ${interview.job_title}. Your current hiring status is: ${decision}.`,
        correlationId: req.correlationId || 'cor_unknown',
      });
    }

    appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: isOverride ? 'hiring_decision.overridden' : 'hiring_decision.approved',
      resourceType: 'hiring_decision',
      resourceId: interview.id,
      correlationId: req.correlationId || 'cor_unknown',
      metadata: { automatedStatus, decision, isOverride, overrideReason },
    });

    writeOutboxEvent(db, {
      eventName: 'decision.finalized',
      organizationId: ctx.organizationId,
      correlationId: req.correlationId || 'cor_unknown',
      producerService: svc,
      payload: { interviewId: interview.id, candidateId: interview.candidate_id, decision, isOverride },
    });

    return sendOk(res, req, svc, {
      decisionRecord: db.prepare('SELECT * FROM eval_hiring_decisions WHERE interview_id = ?').get(interview.id),
    });
  });

  return router;
}
