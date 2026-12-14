import crypto from 'node:crypto';
import type { AppDatabase } from '../../database/runtime-db.ts';
import {
  PublishQuestionSchema,
  SubmitCandidateAnswerSchema,
  UpdateDeliveryStatusSchema,
} from '../../packages/validation/index.ts';
import {
  appendAuditLog,
  createServiceRouter,
  sendError,
  sendOk,
  writeOutboxEvent,
  type GatewayRequest,
} from '../../packages/api-client/service-kit.ts';
import { hasPermission } from '../../packages/security/index.ts';
import { PublishedQuestionStatus, RoleCode } from '../../packages/shared-types/index.ts';

export type RoomBroadcaster = (interviewId: string, event: { type: string; payload: unknown }) => void;

export function sanitizeSnapshotForRole(snapshotJson: string, isCandidate: boolean): Record<string, unknown> {
  const parsed = JSON.parse(snapshotJson) as Record<string, unknown>;
  if (!isCandidate) return parsed;
  const { expectedAnswer: _ea, alternativeAnswers: _aa, evaluationRubric: _er, ...safe } = parsed;
  return safe;
}

export function createQuestionDeliveryRouter(db: AppDatabase, broadcastToRoom?: RoomBroadcaster) {
  const router = createServiceRouter();
  const svc = 'question-delivery-service';

  router.get('/health', (_req, res) => {
    res.json({ service: svc, status: 'healthy', schema: 'question_delivery' });
  });

  // Fetch complete synchronized room state (supports candidate reconnection & state restore)
  router.get('/:interviewId/state', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    const interviewId = req.params.interviewId;
    const isCandidate = ctx.roleCode === RoleCode.CANDIDATE;

    const interview = await db.get<{ id: string; organization_id: string; status: string; candidate_id: string }>(
      'SELECT id, organization_id, status, candidate_id FROM int_interviews WHERE id = ? AND organization_id = ?',
      interviewId,
      ctx.organizationId,
    );
    if (!interview) return sendError(res, req, svc, 404, 'NOT_FOUND', 'Interview not found');

    if (isCandidate) {
      const cand = await db.get<{ email: string }>('SELECT email FROM cand_candidates WHERE id = ?', interview.candidate_id);
      if (!cand || cand.email !== ctx.email) {
        return sendError(res, req, svc, 403, 'FORBIDDEN', 'Unauthorized interview room access');
      }
    }

    const publishedRaw = await db.all<Record<string, unknown>>(
      'SELECT * FROM qd_published_questions WHERE interview_id = ? ORDER BY sort_order ASC, published_at ASC',
      interviewId,
    );

    // Enforce API-level candidate visibility restrictions
    const publishedQuestions = publishedRaw
      .filter((pq) => (!isCandidate ? true : pq.status !== PublishedQuestionStatus.WITHDRAWN))
      .map((pq) => ({
        ...pq,
        snapshot: sanitizeSnapshotForRole(String(pq.snapshot_json), isCandidate),
        snapshot_json: undefined,
      }));

    const queue = isCandidate
      ? []
      : await db.all(
          `SELECT qq.*, q.title, q.module, q.topic, q.difficulty, q.question_type, q.max_marks, q.expected_duration_seconds
           FROM qd_queues qq
           JOIN qb_questions q ON q.id = qq.question_id
           WHERE qq.interview_id = ? AND qq.status = 'Queued'
           ORDER BY qq.sort_order ASC`,
          interviewId,
        );

    const answers = await db.all('SELECT * FROM qd_candidate_answers WHERE interview_id = ?', interviewId);

    const codeSubmissions = await db.all(
      'SELECT * FROM qd_code_submissions WHERE interview_id = ? ORDER BY created_at DESC LIMIT 30',
      interviewId,
    );

    const chatMessages = await db.all(
      'SELECT * FROM qd_chat_messages WHERE interview_id = ? ORDER BY created_at ASC LIMIT 100',
      interviewId,
    );

    return sendOk(res, req, svc, {
      interviewId,
      interviewStatus: interview.status,
      publishedQuestions,
      queue,
      answers,
      codeSubmissions,
      chatMessages,
    });
  });

  // Publish immediately or add to queue
  router.post('/:interviewId/publish', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (ctx.roleCode === RoleCode.CANDIDATE || !hasPermission(ctx.permissions, 'interview:conduct')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Only authorized interviewers can publish questions');
    }

    const parsed = PublishQuestionSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'Invalid publish payload', parsed.error.flatten());
    }

    const interviewId = req.params.interviewId;
    const interview = await db.get(
      'SELECT id, organization_id FROM int_interviews WHERE id = ? AND organization_id = ?',
      interviewId,
      ctx.organizationId,
    );
    if (!interview) return sendError(res, req, svc, 404, 'NOT_FOUND', 'Interview not found');

    const d = parsed.data;
    const now = new Date().toISOString();

    let snapshot: Record<string, unknown>;
    let sourceQuestionId: string | null = null;

    if (d.questionId) {
      const q = await db.get<Record<string, unknown>>(
        'SELECT * FROM qb_questions WHERE id = ? AND organization_id = ? AND deleted_at IS NULL',
        d.questionId,
        ctx.organizationId,
      );
      if (!q) return sendError(res, req, svc, 404, 'QUESTION_NOT_FOUND', 'Question not found in organization');

      sourceQuestionId = String(q.id);
      snapshot = {
        id: q.id,
        questionCode: q.question_code,
        title: q.title,
        description: q.description,
        module: q.module,
        topic: q.topic,
        subtopic: q.subtopic,
        difficulty: q.difficulty,
        questionType: q.question_type,
        expectedAnswer: q.expected_answer,
        alternativeAnswers: JSON.parse(String(q.alternative_answers_json || '[]')),
        evaluationRubric: q.evaluation_rubric,
        maxMarks: Number(q.max_marks),
        weightage: Number(q.weightage),
        expectedDurationSeconds: Number(q.expected_duration_seconds),
        isMandatory: d.isMandatory ?? Boolean(q.is_mandatory),
        isCritical: Boolean(q.is_critical),
        codeSnippet: q.code_snippet || '',
        codeLanguage: q.code_language || 'plaintext',
      };
    } else if (d.customQuestion) {
      const cq = d.customQuestion;
      snapshot = {
        id: `custom_${crypto.randomUUID().slice(0, 8)}`,
        questionCode: 'CUSTOM',
        title: cq.title,
        description: cq.description,
        module: cq.module,
        topic: cq.topic,
        subtopic: 'Custom',
        difficulty: cq.difficulty,
        questionType: cq.questionType,
        expectedAnswer: cq.expectedAnswer,
        alternativeAnswers: [],
        evaluationRubric: cq.evaluationRubric,
        maxMarks: cq.maxMarks,
        weightage: 1,
        expectedDurationSeconds: cq.expectedDurationSeconds,
        isMandatory: d.isMandatory ?? cq.isMandatory,
        isCritical: cq.isCritical,
        codeSnippet: '',
        codeLanguage: 'plaintext',
      };
    } else {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'Either questionId or customQuestion is required');
    }

    if (d.mode === 'queue') {
      if (!sourceQuestionId) {
        return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'Only saved bank questions can be queued');
      }
      const maxOrder = await db.get<{ m: number }>(
        'SELECT COALESCE(MAX(sort_order), 0) as m FROM qd_queues WHERE interview_id = ?',
        interviewId,
      );
      const qId = `qq_${crypto.randomUUID().slice(0, 8)}`;
      await db.run(
        `INSERT INTO qd_queues (id, organization_id, interview_id, question_id, sort_order, is_mandatory, status, added_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, 'Queued', ?, ?)`,
        qId,
        ctx.organizationId,
        interviewId,
        sourceQuestionId,
        Number(maxOrder?.m ?? 0) + 1,
        snapshot.isMandatory ? 1 : 0,
        ctx.userId,
        now,
      );

      broadcastToRoom?.(interviewId, { type: 'queue:updated', payload: { interviewId } });
      return sendOk(res, req, svc, { queuedId: qId }, undefined, 201);
    }

    // Publish immediately with immutable snapshot
    const pqId = `pq_${crypto.randomUUID().slice(0, 8)}`;
    const maxSort = await db.get<{ m: number }>(
      'SELECT COALESCE(MAX(sort_order), 0) as m FROM qd_published_questions WHERE interview_id = ?',
      interviewId,
    );

    await db.run(
      `INSERT INTO qd_published_questions (
        id, organization_id, interview_id, source_question_id, parent_published_id, snapshot_json,
        module, topic, difficulty, question_type, max_marks, weightage, expected_duration_seconds,
        is_mandatory, is_critical, status, published_by, published_at, timer_started_at, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Published', ?, ?, ?, ?)`,
      pqId,
      ctx.organizationId,
      interviewId,
      sourceQuestionId,
      d.parentPublishedId || null,
      JSON.stringify(snapshot),
      String(snapshot.module),
      String(snapshot.topic),
      String(snapshot.difficulty),
      String(snapshot.questionType),
      Number(snapshot.maxMarks),
      Number(snapshot.weightage || 1),
      Number(snapshot.expectedDurationSeconds || 300),
      snapshot.isMandatory ? 1 : 0,
      snapshot.isCritical ? 1 : 0,
      ctx.userId,
      now,
      now,
      Number(maxSort?.m ?? 0) + 1,
    );

    if (sourceQuestionId) {
      await db.run('UPDATE qb_questions SET interview_frequency = interview_frequency + 1 WHERE id = ?', sourceQuestionId);
      await db.run(
        "UPDATE qd_queues SET status = 'Published' WHERE interview_id = ? AND question_id = ? AND status = 'Queued'",
        interviewId,
        sourceQuestionId,
      );
    }

    await db.run(
      `INSERT INTO qd_events (id, organization_id, interview_id, published_question_id, event_type, actor_id, metadata_json, created_at)
       VALUES (?, ?, ?, ?, 'question.published', ?, ?, ?)`,
      `qde_${crypto.randomUUID().slice(0, 8)}`,
      ctx.organizationId,
      interviewId,
      pqId,
      ctx.userId,
      JSON.stringify({ title: snapshot.title }),
      now,
    );

    await appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'question_delivery.published',
      resourceType: 'published_question',
      resourceId: pqId,
      correlationId: req.correlationId || 'cor_unknown',
      metadata: { interviewId, sourceQuestionId },
    });

    await writeOutboxEvent(db, {
      eventName: 'question.published',
      organizationId: ctx.organizationId,
      correlationId: req.correlationId || 'cor_unknown',
      producerService: svc,
      payload: { interviewId, publishedQuestionId: pqId },
    });

    const createdRow = (await db.get<Record<string, unknown>>('SELECT * FROM qd_published_questions WHERE id = ?', pqId))!;
    // Broadcast candidate-safe payload over WebSocket; interviewers fetch/merge full snapshot via state sync
    broadcastToRoom?.(interviewId, {
      type: 'question:published',
      payload: {
        ...createdRow,
        snapshot: sanitizeSnapshotForRole(String(createdRow.snapshot_json), true),
        snapshot_json: undefined,
      },
    });

    return sendOk(
      res,
      req,
      svc,
      {
        publishedQuestion: {
          ...createdRow,
          snapshot,
          snapshot_json: undefined,
        },
      },
      undefined,
      201,
    );
  });

  // Update queue order or publish next from queue
  router.post('/:interviewId/publish-next', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    if (ctx.roleCode === RoleCode.CANDIDATE || !hasPermission(ctx.permissions, 'interview:conduct')) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Unauthorized');
    }
    const nextItem = await db.get<{ id: string; question_id: string; is_mandatory: number }>(
      "SELECT * FROM qd_queues WHERE interview_id = ? AND organization_id = ? AND status = 'Queued' ORDER BY sort_order ASC LIMIT 1",
      req.params.interviewId,
      ctx.organizationId,
    );

    if (!nextItem) {
      return sendError(res, req, svc, 404, 'QUEUE_EMPTY', 'No queued questions remaining');
    }

    req.body = { questionId: nextItem.question_id, mode: 'publish_now', isMandatory: Boolean(nextItem.is_mandatory) };
    const q = (await db.get<Record<string, unknown>>('SELECT * FROM qb_questions WHERE id = ?', nextItem.question_id))!;
    const now = new Date().toISOString();
    const pqId = `pq_${crypto.randomUUID().slice(0, 8)}`;
    const snapshot = {
      id: q.id,
      questionCode: q.question_code,
      title: q.title,
      description: q.description,
      module: q.module,
      topic: q.topic,
      difficulty: q.difficulty,
      questionType: q.question_type,
      expectedAnswer: q.expected_answer,
      evaluationRubric: q.evaluation_rubric,
      maxMarks: Number(q.max_marks),
      codeSnippet: q.code_snippet || '',
      codeLanguage: q.code_language || 'plaintext',
    };
    const maxSort = await db.get<{ m: number }>(
      'SELECT COALESCE(MAX(sort_order), 0) as m FROM qd_published_questions WHERE interview_id = ?',
      req.params.interviewId,
    );

    await db.run(
      `INSERT INTO qd_published_questions (
        id, organization_id, interview_id, source_question_id, snapshot_json,
        module, topic, difficulty, question_type, max_marks, weightage, expected_duration_seconds,
        is_mandatory, is_critical, status, published_by, published_at, timer_started_at, sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Published', ?, ?, ?, ?)`,
      pqId,
      ctx.organizationId,
      req.params.interviewId,
      nextItem.question_id,
      JSON.stringify(snapshot),
      String(q.module),
      String(q.topic),
      String(q.difficulty),
      String(q.question_type),
      Number(q.max_marks),
      Number(q.weightage || 1),
      Number(q.expected_duration_seconds || 300),
      Number(nextItem.is_mandatory || 0),
      Number(q.is_critical || 0),
      ctx.userId,
      now,
      now,
      Number(maxSort?.m ?? 0) + 1,
    );
    await db.run("UPDATE qd_queues SET status = 'Published' WHERE id = ?", nextItem.id);
    await db.run('UPDATE qb_questions SET interview_frequency = interview_frequency + 1 WHERE id = ?', nextItem.question_id);

    const createdRow = (await db.get<Record<string, unknown>>('SELECT * FROM qd_published_questions WHERE id = ?', pqId))!;
    broadcastToRoom?.(req.params.interviewId, {
      type: 'question:published',
      payload: {
        ...createdRow,
        snapshot: sanitizeSnapshotForRole(String(createdRow.snapshot_json), true),
        snapshot_json: undefined,
      },
    });

    return sendOk(res, req, svc, { publishedQuestion: { ...createdRow, snapshot, snapshot_json: undefined } }, undefined, 201);
  });

  // Update status / timer (acknowledge, answering, pause timer, extend, skip, withdraw)
  router.patch('/:interviewId/published/:pqId', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    const parsed = UpdateDeliveryStatusSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'Invalid delivery status payload', parsed.error.flatten());
    }

    const pq = await db.get<Record<string, unknown>>(
      'SELECT * FROM qd_published_questions WHERE id = ? AND interview_id = ? AND organization_id = ?',
      req.params.pqId,
      req.params.interviewId,
      ctx.organizationId,
    );
    if (!pq) return sendError(res, req, svc, 404, 'NOT_FOUND', 'Published question not found');

    const isCandidate = ctx.roleCode === RoleCode.CANDIDATE;
    const { status, extendSeconds } = parsed.data;
    if (isCandidate && ![PublishedQuestionStatus.ACKNOWLEDGED, PublishedQuestionStatus.ANSWERING, PublishedQuestionStatus.ANSWERED].includes(status)) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'Candidates may only acknowledge or mark answering/answered');
    }

    const now = new Date().toISOString();
    await db.run(
      `UPDATE qd_published_questions SET
        status = ?,
        extended_seconds = extended_seconds + ?,
        acknowledged_at = CASE WHEN ? = 'Acknowledged' AND acknowledged_at IS NULL THEN ? ELSE acknowledged_at END,
        answered_at = CASE WHEN ? = 'Answered' AND answered_at IS NULL THEN ? ELSE answered_at END
      WHERE id = ?`,
      status,
      extendSeconds || 0,
      status,
      now,
      status,
      now,
      req.params.pqId,
    );

    await db.run(
      `INSERT INTO qd_events (id, organization_id, interview_id, published_question_id, event_type, actor_id, metadata_json, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      `qde_${crypto.randomUUID().slice(0, 8)}`,
      ctx.organizationId,
      req.params.interviewId,
      req.params.pqId,
      `question.${status.toLowerCase()}`,
      ctx.userId,
      JSON.stringify({ extendSeconds: extendSeconds || 0 }),
      now,
    );

    broadcastToRoom?.(req.params.interviewId, {
      type: 'question:status_changed',
      payload: { publishedQuestionId: req.params.pqId, status, extendSeconds: extendSeconds || 0 },
    });

    return sendOk(res, req, svc, { publishedQuestionId: req.params.pqId, status });
  });

  // Candidate Answer & Code Editor Submission + Autosave + History
  router.post('/:interviewId/answer', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    const parsed = SubmitCandidateAnswerSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'Invalid answer payload', parsed.error.flatten());
    }

    const d = parsed.data;
    const now = new Date().toISOString();
    const interview = await db.get<{ candidate_id: string }>(
      'SELECT candidate_id FROM int_interviews WHERE id = ? AND organization_id = ?',
      req.params.interviewId,
      ctx.organizationId,
    );
    if (!interview) return sendError(res, req, svc, 404, 'NOT_FOUND', 'Interview not found');

    await db.run(
      `INSERT INTO qd_candidate_answers (
        id, organization_id, interview_id, published_question_id, candidate_id,
        answer_text, code_content, code_language, is_final, submitted_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(published_question_id) DO UPDATE SET
        answer_text = excluded.answer_text,
        code_content = COALESCE(excluded.code_content, qd_candidate_answers.code_content),
        code_language = COALESCE(excluded.code_language, qd_candidate_answers.code_language),
        is_final = excluded.is_final,
        updated_at = excluded.updated_at`,
      `ans_${crypto.randomUUID().slice(0, 8)}`,
      ctx.organizationId,
      req.params.interviewId,
      d.publishedQuestionId,
      interview.candidate_id,
      d.answerText,
      d.codeContent || '',
      d.codeLanguage || 'plaintext',
      d.isFinal ? 1 : 0,
      now,
      now,
    );

    if (d.codeContent !== undefined) {
      await db.run(
        `INSERT INTO qd_code_submissions (id, organization_id, interview_id, published_question_id, candidate_id, language, code_content, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        `code_${crypto.randomUUID().slice(0, 8)}`,
        ctx.organizationId,
        req.params.interviewId,
        d.publishedQuestionId,
        interview.candidate_id,
        d.codeLanguage || 'plaintext',
        d.codeContent,
        now,
      );
    }

    if (d.isFinal) {
      await db.run(
        "UPDATE qd_published_questions SET status = 'Answered', answered_at = ? WHERE id = ?",
        now,
        d.publishedQuestionId,
      );
    }

    broadcastToRoom?.(req.params.interviewId, {
      type: 'answer:updated',
      payload: {
        publishedQuestionId: d.publishedQuestionId,
        answerText: d.answerText,
        codeContent: d.codeContent,
        codeLanguage: d.codeLanguage,
        isFinal: d.isFinal,
        updatedAt: now,
      },
    });

    return sendOk(res, req, svc, { saved: true, updatedAt: now });
  });

  // Live room chat message persistence + broadcast
  router.post('/:interviewId/chat', async (req: GatewayRequest, res) => {
    const ctx = req.authContext!;
    const text = String((req.body as { message?: string })?.message || '').trim();
    if (!text || text.length > 2000) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'Message must be 1-2000 characters');
    }

    const id = `msg_${crypto.randomUUID().slice(0, 8)}`;
    const now = new Date().toISOString();
    await db.run(
      `INSERT INTO qd_chat_messages (id, organization_id, interview_id, sender_id, sender_name, sender_role, message_text, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      ctx.organizationId,
      req.params.interviewId,
      ctx.userId,
      ctx.fullName,
      ctx.roleCode,
      text,
      now,
    );

    const msg = await db.get('SELECT * FROM qd_chat_messages WHERE id = ?', id);
    broadcastToRoom?.(req.params.interviewId, { type: 'chat:message', payload: msg });
    return sendOk(res, req, svc, { message: msg }, undefined, 201);
  });

  return router;
}
