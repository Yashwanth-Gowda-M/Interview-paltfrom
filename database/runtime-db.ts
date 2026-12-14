import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import pg from 'pg';
import { getRuntimeConfig } from '../packages/configuration/index.ts';

// Ensure PostgreSQL BIGINT (COUNT(*), OID 20) and NUMERIC (OID 1700) parse as JS numbers instead of strings
pg.types.setTypeParser(20, (val: string) => Number(val));
pg.types.setTypeParser(1700, (val: string) => Number(val));

export interface AppDatabase {
  dialect: 'sqlite' | 'postgres';
  get<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | undefined>;
  all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]>;
  run(sql: string, ...params: unknown[]): Promise<{ changes: number }>;
  exec(sql: string): Promise<void>;
  transaction<T>(fn: (tx: AppDatabase) => Promise<T>): Promise<T>;
}

/**
 * Translates SQLite-flavored SQL used in this codebase to PostgreSQL-compatible SQL:
 * - Positional `?` placeholders outside `'...'` literals -> `$1, $2, ...`
 * - `INSERT OR IGNORE INTO ...` -> `INSERT INTO ... ON CONFLICT DO NOTHING`
 * - `GROUP_CONCAT(col)` -> `STRING_AGG(col, ',')`
 * - Standalone `LIKE` outside `'...'` literals -> `ILIKE`
 */
export function translateSqlToPostgres(sql: string): string {
  let out = '';
  let paramIdx = 1;
  let inSingleQuote = false;

  for (let i = 0; i < sql.length; i += 1) {
    const ch = sql[i];
    if (ch === "'") {
      out += ch;
      if (inSingleQuote && sql[i + 1] === "'") {
        out += "'";
        i += 1;
      } else {
        inSingleQuote = !inSingleQuote;
      }
      continue;
    }

    if (!inSingleQuote && ch === '?') {
      out += `$${paramIdx}`;
      paramIdx += 1;
      continue;
    }

    if (!inSingleQuote && sql.slice(i, i + 4).toUpperCase() === 'LIKE') {
      const prev = i > 0 ? sql[i - 1] : ' ';
      const next = i + 4 < sql.length ? sql[i + 4] : ' ';
      if (!/[A-Za-z0-9_]/.test(prev) && !/[A-Za-z0-9_]/.test(next)) {
        out += 'ILIKE';
        i += 3;
        continue;
      }
    }

    out += ch;
  }

  out = out.replace(/\bGROUP_CONCAT\s*\(([^)]+)\)/gi, "STRING_AGG($1, ',')");

  if (/\bINSERT\s+OR\s+IGNORE\s+INTO\b/i.test(out)) {
    out = out.replace(/\bINSERT\s+OR\s+IGNORE\s+INTO\b/gi, 'INSERT INTO');
    if (!/\bON\s+CONFLICT\b/i.test(out)) {
      const trimmed = out.trimEnd();
      if (trimmed.endsWith(';')) {
        out = `${trimmed.slice(0, -1)} ON CONFLICT DO NOTHING;`;
      } else {
        out = `${trimmed} ON CONFLICT DO NOTHING`;
      }
    }
  }

  return out;
}

class SqliteDatabase implements AppDatabase {
  public readonly dialect = 'sqlite' as const;
  private readonly raw: DatabaseSync;
  private txChain: Promise<unknown> = Promise.resolve();

  constructor(raw: DatabaseSync) {
    this.raw = raw;
  }

  async get<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | undefined> {
    return this.raw.prepare(sql).get(...(params as SQLInputValue[])) as T | undefined;
  }

  async all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]> {
    return this.raw.prepare(sql).all(...(params as SQLInputValue[])) as T[];
  }

  async run(sql: string, ...params: unknown[]): Promise<{ changes: number }> {
    const res = this.raw.prepare(sql).run(...(params as SQLInputValue[]));
    return { changes: Number(res.changes ?? 0) };
  }

  async exec(sql: string): Promise<void> {
    this.raw.exec(sql);
  }

  async transaction<T>(fn: (tx: AppDatabase) => Promise<T>): Promise<T> {
    const runTx = async (): Promise<T> => {
      this.raw.exec('BEGIN');
      try {
        const result = await fn(this);
        this.raw.exec('COMMIT');
        return result;
      } catch (err) {
        try {
          this.raw.exec('ROLLBACK');
        } catch {
          // Ignore rollback failure if connection closed
        }
        throw err;
      }
    };
    const next = this.txChain.then(runTx, runTx);
    this.txChain = next.catch(() => undefined);
    return next;
  }
}

class PgClientDatabase implements AppDatabase {
  public readonly dialect = 'postgres' as const;
  private readonly queryable: pg.Pool | pg.PoolClient;
  private readonly poolForTx?: pg.Pool;

  constructor(queryable: pg.Pool | pg.PoolClient, poolForTx?: pg.Pool) {
    this.queryable = queryable;
    this.poolForTx = poolForTx;
  }

  async get<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T | undefined> {
    const res = await this.queryable.query(translateSqlToPostgres(sql), params);
    return (res.rows[0] as T | undefined) ?? undefined;
  }

  async all<T = Record<string, unknown>>(sql: string, ...params: unknown[]): Promise<T[]> {
    const res = await this.queryable.query(translateSqlToPostgres(sql), params);
    return res.rows as T[];
  }

  async run(sql: string, ...params: unknown[]): Promise<{ changes: number }> {
    const res = await this.queryable.query(translateSqlToPostgres(sql), params);
    return { changes: Number(res.rowCount ?? 0) };
  }

  async exec(sql: string): Promise<void> {
    await this.queryable.query(sql);
  }

  async transaction<T>(fn: (tx: AppDatabase) => Promise<T>): Promise<T> {
    if (!this.poolForTx) {
      return fn(this);
    }
    const client = await this.poolForTx.connect();
    try {
      await client.query('BEGIN');
      const txDb = new PgClientDatabase(client);
      const result = await fn(txDb);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }
}

const SCHEMA_SQL = `
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;


    -- 1. IDENTITY SCHEMA
    CREATE TABLE IF NOT EXISTS identity_users (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      title TEXT DEFAULT '',
      timezone TEXT DEFAULT 'UTC',
      is_active INTEGER NOT NULL DEFAULT 1,
      is_super_admin INTEGER NOT NULL DEFAULT 0,
      last_login_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS identity_otp_requests (
      id TEXT PRIMARY KEY,
      email TEXT NOT NULL,
      otp_hash TEXT NOT NULL,
      otp_salt TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      max_attempts INTEGER NOT NULL DEFAULT 5,
      used_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_otp_email ON identity_otp_requests(email, created_at);

    CREATE TABLE IF NOT EXISTS identity_sessions (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      active_organization_id TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      user_agent TEXT DEFAULT '',
      ip_address TEXT DEFAULT '',
      expires_at TEXT NOT NULL,
      revoked_at TEXT,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_sessions_user ON identity_sessions(user_id, revoked_at);

    CREATE TABLE IF NOT EXISTS identity_mfa_configurations (
      user_id TEXT PRIMARY KEY,
      totp_secret TEXT NOT NULL,
      is_enabled INTEGER NOT NULL DEFAULT 0,
      verified_at TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS identity_login_history (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      email TEXT NOT NULL,
      organization_id TEXT,
      status TEXT NOT NULL,
      ip_address TEXT DEFAULT '',
      user_agent TEXT DEFAULT '',
      failure_reason TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );

    -- 2. ORGANIZATION SCHEMA
    CREATE TABLE IF NOT EXISTS org_organizations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      industry TEXT NOT NULL DEFAULT 'Technology',
      primary_color TEXT NOT NULL DEFAULT '#1D4ED8',
      logo_text TEXT NOT NULL DEFAULT 'TG',
      timezone TEXT NOT NULL DEFAULT 'UTC',
      is_active INTEGER NOT NULL DEFAULT 1,
      data_retention_days INTEGER NOT NULL DEFAULT 365,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS org_departments (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      name TEXT NOT NULL,
      code TEXT NOT NULL,
      head_user_id TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(organization_id, code)
    );
    CREATE INDEX IF NOT EXISTS idx_dept_org ON org_departments(organization_id);

    CREATE TABLE IF NOT EXISTS org_memberships (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      department_id TEXT,
      role_code TEXT NOT NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      UNIQUE(organization_id, user_id)
    );
    CREATE INDEX IF NOT EXISTS idx_membership_org ON org_memberships(organization_id, user_id);

    CREATE TABLE IF NOT EXISTS org_settings (
      organization_id TEXT PRIMARY KEY,
      grading_scale_json TEXT NOT NULL,
      blind_panel_evaluation INTEGER NOT NULL DEFAULT 0,
      recording_enabled INTEGER NOT NULL DEFAULT 0,
      otp_expiry_minutes INTEGER NOT NULL DEFAULT 10,
      updated_at TEXT NOT NULL
    );

    -- 3. AUTHORIZATION SCHEMA
    CREATE TABLE IF NOT EXISTS authz_roles (
      id TEXT PRIMARY KEY,
      organization_id TEXT,
      code TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      is_system INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      UNIQUE(organization_id, code)
    );

    CREATE TABLE IF NOT EXISTS authz_permissions (
      code TEXT PRIMARY KEY,
      category TEXT NOT NULL,
      description TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS authz_role_permissions (
      role_id TEXT NOT NULL,
      permission_code TEXT NOT NULL,
      PRIMARY KEY (role_id, permission_code)
    );

    CREATE TABLE IF NOT EXISTS authz_user_roles (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      role_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(organization_id, user_id, role_id)
    );

    -- 4. CANDIDATE SCHEMA
    CREATE TABLE IF NOT EXISTS cand_candidates (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      candidate_code TEXT NOT NULL,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT DEFAULT '',
      current_designation TEXT DEFAULT '',
      total_experience_years REAL NOT NULL DEFAULT 0,
      relevant_experience_years REAL NOT NULL DEFAULT 0,
      applied_job_id TEXT,
      skills_json TEXT NOT NULL DEFAULT '[]',
      resume_summary TEXT DEFAULT '',
      recruiter_remarks TEXT DEFAULT '',
      interview_status TEXT NOT NULL DEFAULT 'Applied',
      final_hiring_status TEXT NOT NULL DEFAULT 'Decision Pending',
      retention_days INTEGER NOT NULL DEFAULT 365,
      deleted_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(organization_id, email)
    );
    CREATE INDEX IF NOT EXISTS idx_cand_org ON cand_candidates(organization_id, final_hiring_status);

    CREATE TABLE IF NOT EXISTS cand_documents (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      candidate_id TEXT NOT NULL,
      document_type TEXT NOT NULL,
      file_name TEXT NOT NULL,
      content_text TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS cand_applications (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      candidate_id TEXT NOT NULL,
      job_id TEXT NOT NULL,
      current_round INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'Active',
      created_at TEXT NOT NULL
    );

    -- 5. JOB SCHEMA
    CREATE TABLE IF NOT EXISTS job_profiles (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      job_code TEXT NOT NULL,
      title TEXT NOT NULL,
      department_id TEXT,
      description TEXT NOT NULL,
      required_experience_years REAL NOT NULL DEFAULT 0,
      mandatory_skills_json TEXT NOT NULL DEFAULT '[]',
      optional_skills_json TEXT NOT NULL DEFAULT '[]',
      required_technologies_json TEXT NOT NULL DEFAULT '[]',
      interview_rounds_json TEXT NOT NULL DEFAULT '[]',
      overall_passing_score REAL NOT NULL DEFAULT 70,
      selection_criteria_id TEXT,
      is_template INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Open',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_job_org ON job_profiles(organization_id, status);

    CREATE TABLE IF NOT EXISTS job_skills (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      job_id TEXT NOT NULL,
      skill_name TEXT NOT NULL,
      is_mandatory INTEGER NOT NULL DEFAULT 1,
      min_score REAL NOT NULL DEFAULT 60
    );

    CREATE TABLE IF NOT EXISTS job_templates (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      name TEXT NOT NULL,
      config_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    -- 6. QUESTION BANK SCHEMA
    CREATE TABLE IF NOT EXISTS qb_domains (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      name TEXT NOT NULL,
      UNIQUE(organization_id, name)
    );

    CREATE TABLE IF NOT EXISTS qb_job_roles (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      domain_name TEXT NOT NULL,
      name TEXT NOT NULL,
      UNIQUE(organization_id, domain_name, name)
    );

    CREATE TABLE IF NOT EXISTS qb_modules (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      job_role_name TEXT NOT NULL,
      name TEXT NOT NULL,
      UNIQUE(organization_id, job_role_name, name)
    );

    CREATE TABLE IF NOT EXISTS qb_topics (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      module_name TEXT NOT NULL,
      name TEXT NOT NULL,
      UNIQUE(organization_id, module_name, name)
    );

    CREATE TABLE IF NOT EXISTS qb_subtopics (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      topic_name TEXT NOT NULL,
      name TEXT NOT NULL,
      UNIQUE(organization_id, topic_name, name)
    );

    CREATE TABLE IF NOT EXISTS qb_questions (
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
      technology TEXT NOT NULL DEFAULT 'General',
      technology_version TEXT NOT NULL DEFAULT 'Latest',
      difficulty TEXT NOT NULL,
      experience_level TEXT NOT NULL DEFAULT 'Mid-Senior',
      question_type TEXT NOT NULL,
      expected_answer TEXT NOT NULL,
      alternative_answers_json TEXT NOT NULL DEFAULT '[]',
      evaluation_rubric TEXT NOT NULL,
      max_marks REAL NOT NULL DEFAULT 10,
      weightage REAL NOT NULL DEFAULT 1,
      expected_duration_seconds INTEGER NOT NULL DEFAULT 300,
      priority TEXT NOT NULL DEFAULT 'Medium',
      tags_json TEXT NOT NULL DEFAULT '[]',
      interview_frequency INTEGER NOT NULL DEFAULT 0,
      is_mandatory INTEGER NOT NULL DEFAULT 0,
      is_critical INTEGER NOT NULL DEFAULT 0,
      code_snippet TEXT DEFAULT '',
      code_language TEXT DEFAULT 'plaintext',
      created_by TEXT NOT NULL,
      approved_by TEXT,
      version INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'Active',
      content_hash TEXT NOT NULL,
      deleted_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_qb_org_filters ON qb_questions(organization_id, domain, job_role, module, topic, difficulty, question_type, status);
    CREATE INDEX IF NOT EXISTS idx_qb_hash ON qb_questions(organization_id, content_hash);

    CREATE TABLE IF NOT EXISTS qb_question_versions (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      question_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      snapshot_json TEXT NOT NULL,
      changed_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS qb_question_collections (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      name TEXT NOT NULL,
      description TEXT DEFAULT '',
      job_role TEXT DEFAULT '',
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS qb_question_collection_items (
      collection_id TEXT NOT NULL,
      question_id TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (collection_id, question_id)
    );

    CREATE TABLE IF NOT EXISTS qb_question_favorites (
      user_id TEXT NOT NULL,
      question_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY (user_id, question_id)
    );

    CREATE TABLE IF NOT EXISTS qb_question_imports (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      imported_by TEXT NOT NULL,
      file_name TEXT NOT NULL,
      total_rows INTEGER NOT NULL,
      inserted_rows INTEGER NOT NULL,
      duplicate_rows INTEGER NOT NULL,
      failed_rows INTEGER NOT NULL,
      errors_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    -- 7. INTERVIEW SCHEMA
    CREATE TABLE IF NOT EXISTS int_templates (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      name TEXT NOT NULL,
      job_role TEXT NOT NULL,
      rounds_json TEXT NOT NULL,
      default_duration_minutes INTEGER NOT NULL DEFAULT 60,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS int_interviews (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      interview_code TEXT NOT NULL,
      title TEXT NOT NULL,
      candidate_id TEXT NOT NULL,
      job_id TEXT NOT NULL,
      round_name TEXT NOT NULL,
      round_order INTEGER NOT NULL DEFAULT 1,
      scheduled_at_utc TEXT NOT NULL,
      ends_at_utc TEXT NOT NULL,
      duration_minutes INTEGER NOT NULL DEFAULT 60,
      timezone TEXT NOT NULL DEFAULT 'UTC',
      question_collection_id TEXT,
      selection_criteria_id TEXT,
      aggregation_mode TEXT NOT NULL DEFAULT 'average',
      blind_evaluation INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Scheduled',
      invite_token_hash TEXT NOT NULL,
      invite_expires_at TEXT NOT NULL,
      started_at TEXT,
      ended_at TEXT,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_int_org_status ON int_interviews(organization_id, status, scheduled_at_utc);

    CREATE TABLE IF NOT EXISTS int_rounds (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      interview_id TEXT NOT NULL,
      round_name TEXT NOT NULL,
      round_order INTEGER NOT NULL,
      duration_minutes INTEGER NOT NULL,
      passing_score REAL NOT NULL DEFAULT 70,
      weightage REAL NOT NULL DEFAULT 100,
      is_mandatory INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'Scheduled'
    );

    CREATE TABLE IF NOT EXISTS int_panels (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      interview_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      is_lead INTEGER NOT NULL DEFAULT 0,
      weightage REAL NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      UNIQUE(interview_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS int_participants (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      interview_id TEXT NOT NULL,
      user_id TEXT,
      candidate_id TEXT,
      display_name TEXT NOT NULL,
      participant_role TEXT NOT NULL,
      admitted INTEGER NOT NULL DEFAULT 0,
      joined_at TEXT,
      left_at TEXT
    );

    CREATE TABLE IF NOT EXISTS int_status_history (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      interview_id TEXT NOT NULL,
      from_status TEXT,
      to_status TEXT NOT NULL,
      changed_by TEXT NOT NULL,
      reason TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );

    -- 8. MEETING SCHEMA
    CREATE TABLE IF NOT EXISTS mtg_rooms (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      interview_id TEXT NOT NULL UNIQUE,
      room_name TEXT NOT NULL UNIQUE,
      provider TEXT NOT NULL DEFAULT 'webrtc-ws',
      waiting_room_enabled INTEGER NOT NULL DEFAULT 1,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS mtg_participants (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      participant_identity TEXT NOT NULL,
      display_name TEXT NOT NULL,
      role TEXT NOT NULL,
      admission_status TEXT NOT NULL DEFAULT 'waiting',
      audio_enabled INTEGER NOT NULL DEFAULT 1,
      video_enabled INTEGER NOT NULL DEFAULT 1,
      screen_sharing INTEGER NOT NULL DEFAULT 0,
      connection_quality TEXT NOT NULL DEFAULT 'good',
      updated_at TEXT NOT NULL,
      UNIQUE(room_id, participant_identity)
    );

    CREATE TABLE IF NOT EXISTS mtg_events (
      id TEXT PRIMARY KEY,
      room_id TEXT NOT NULL,
      actor_identity TEXT NOT NULL,
      event_type TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    -- 9. QUESTION DELIVERY SCHEMA
    CREATE TABLE IF NOT EXISTS qd_queues (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      interview_id TEXT NOT NULL,
      question_id TEXT NOT NULL,
      sort_order INTEGER NOT NULL,
      is_mandatory INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Queued',
      added_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS qd_published_questions (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      interview_id TEXT NOT NULL,
      source_question_id TEXT,
      parent_published_id TEXT,
      snapshot_json TEXT NOT NULL,
      module TEXT NOT NULL,
      topic TEXT NOT NULL,
      difficulty TEXT NOT NULL,
      question_type TEXT NOT NULL,
      max_marks REAL NOT NULL,
      weightage REAL NOT NULL DEFAULT 1,
      expected_duration_seconds INTEGER NOT NULL DEFAULT 300,
      extended_seconds INTEGER NOT NULL DEFAULT 0,
      is_mandatory INTEGER NOT NULL DEFAULT 0,
      is_critical INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Published',
      published_by TEXT NOT NULL,
      published_at TEXT NOT NULL,
      acknowledged_at TEXT,
      answered_at TEXT,
      timer_started_at TEXT,
      timer_paused_at TEXT,
      elapsed_seconds INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0
    );
    CREATE INDEX IF NOT EXISTS idx_qd_pub_int ON qd_published_questions(interview_id, sort_order);

    CREATE TABLE IF NOT EXISTS qd_events (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      interview_id TEXT NOT NULL,
      published_question_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS qd_candidate_answers (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      interview_id TEXT NOT NULL,
      published_question_id TEXT NOT NULL UNIQUE,
      candidate_id TEXT NOT NULL,
      answer_text TEXT NOT NULL DEFAULT '',
      code_content TEXT NOT NULL DEFAULT '',
      code_language TEXT NOT NULL DEFAULT 'plaintext',
      is_final INTEGER NOT NULL DEFAULT 0,
      submitted_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS qd_code_submissions (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      interview_id TEXT NOT NULL,
      published_question_id TEXT NOT NULL,
      candidate_id TEXT NOT NULL,
      language TEXT NOT NULL,
      code_content TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS qd_chat_messages (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      interview_id TEXT NOT NULL,
      sender_id TEXT NOT NULL,
      sender_name TEXT NOT NULL,
      sender_role TEXT NOT NULL,
      message_text TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    -- 10. ASSESSMENT SCHEMA
    CREATE TABLE IF NOT EXISTS asm_templates (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      name TEXT NOT NULL,
      dimensions_json TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS asm_question_evaluations (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      interview_id TEXT NOT NULL,
      published_question_id TEXT NOT NULL,
      interviewer_id TEXT NOT NULL,
      outcome_type TEXT NOT NULL,
      max_marks REAL NOT NULL,
      awarded_marks REAL NOT NULL,
      grade TEXT NOT NULL,
      technical_accuracy REAL NOT NULL DEFAULT 0,
      conceptual_understanding REAL NOT NULL DEFAULT 0,
      problem_solving REAL NOT NULL DEFAULT 0,
      practical_knowledge REAL NOT NULL DEFAULT 0,
      communication REAL NOT NULL DEFAULT 0,
      answer_completeness REAL NOT NULL DEFAULT 0,
      comments TEXT DEFAULT '',
      strengths TEXT DEFAULT '',
      weaknesses TEXT DEFAULT '',
      improvement_areas TEXT DEFAULT '',
      is_draft INTEGER NOT NULL DEFAULT 1,
      is_locked INTEGER NOT NULL DEFAULT 0,
      evaluated_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(published_question_id, interviewer_id)
    );

    CREATE TABLE IF NOT EXISTS asm_interviewer_scorecards (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      interview_id TEXT NOT NULL,
      interviewer_id TEXT NOT NULL,
      recommendation TEXT NOT NULL,
      overall_remarks TEXT DEFAULT '',
      total_awarded REAL NOT NULL DEFAULT 0,
      total_max REAL NOT NULL DEFAULT 0,
      overall_percentage REAL NOT NULL DEFAULT 0,
      grade TEXT NOT NULL DEFAULT 'F',
      is_locked INTEGER NOT NULL DEFAULT 0,
      submitted_at TEXT NOT NULL,
      UNIQUE(interview_id, interviewer_id)
    );

    CREATE TABLE IF NOT EXISTS asm_evaluation_history (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      evaluation_id TEXT NOT NULL,
      interview_id TEXT NOT NULL,
      changed_by TEXT NOT NULL,
      previous_marks REAL,
      new_marks REAL,
      previous_outcome TEXT,
      new_outcome TEXT,
      reason TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );

    -- 11. EVALUATION SCHEMA
    CREATE TABLE IF NOT EXISTS eval_selection_criteria (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      name TEXT NOT NULL,
      job_role TEXT NOT NULL,
      overall_passing_score REAL NOT NULL DEFAULT 75,
      minimum_evaluated_questions INTEGER NOT NULL DEFAULT 3,
      minimum_assessment_coverage_pct REAL NOT NULL DEFAULT 60,
      max_failed_critical_questions INTEGER NOT NULL DEFAULT 0,
      skipped_denominator_policy TEXT NOT NULL DEFAULT 'exclude_withdrawn_only',
      current_version INTEGER NOT NULL DEFAULT 1,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS eval_selection_rules (
      id TEXT PRIMARY KEY,
      criteria_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      module_rules_json TEXT NOT NULL,
      additional_rules_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS eval_criteria_versions (
      id TEXT PRIMARY KEY,
      criteria_id TEXT NOT NULL,
      version INTEGER NOT NULL,
      snapshot_json TEXT NOT NULL,
      created_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS eval_interview_results (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      interview_id TEXT NOT NULL UNIQUE,
      criteria_id TEXT NOT NULL,
      criteria_version INTEGER NOT NULL,
      eligibility_status TEXT NOT NULL,
      overall_percentage REAL NOT NULL,
      weighted_percentage REAL NOT NULL,
      grade TEXT NOT NULL,
      module_breakdown_json TEXT NOT NULL,
      rule_results_json TEXT NOT NULL,
      coverage_json TEXT NOT NULL,
      evaluated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS eval_rule_results (
      id TEXT PRIMARY KEY,
      interview_result_id TEXT NOT NULL,
      rule_id TEXT NOT NULL,
      rule_label TEXT NOT NULL,
      required_value TEXT NOT NULL,
      actual_value TEXT NOT NULL,
      passed INTEGER NOT NULL,
      reason TEXT DEFAULT ''
    );

    CREATE TABLE IF NOT EXISTS eval_hiring_decisions (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      interview_id TEXT NOT NULL UNIQUE,
      candidate_id TEXT NOT NULL,
      automated_status TEXT NOT NULL,
      decision TEXT NOT NULL,
      is_override INTEGER NOT NULL DEFAULT 0,
      override_reason TEXT DEFAULT '',
      remarks TEXT NOT NULL,
      decided_by TEXT NOT NULL,
      decided_at TEXT NOT NULL
    );

    -- 12. NOTIFICATION SCHEMA
    CREATE TABLE IF NOT EXISTS notif_templates (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      subject_template TEXT NOT NULL,
      body_template TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(organization_id, event_type)
    );

    CREATE TABLE IF NOT EXISTS notif_notifications (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      recipient_user_id TEXT,
      recipient_email TEXT NOT NULL,
      event_type TEXT NOT NULL,
      subject TEXT NOT NULL,
      body_preview TEXT NOT NULL,
      status TEXT NOT NULL,
      provider TEXT NOT NULL DEFAULT 'resend',
      provider_message_id TEXT DEFAULT '',
      idempotency_key TEXT UNIQUE,
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_notif_org ON notif_notifications(organization_id, created_at);

    CREATE TABLE IF NOT EXISTS notif_delivery_logs (
      id TEXT PRIMARY KEY,
      notification_id TEXT NOT NULL,
      attempt_number INTEGER NOT NULL,
      status TEXT NOT NULL,
      response_payload TEXT DEFAULT '',
      created_at TEXT NOT NULL
    );

    -- 13. REPORTING SCHEMA
    CREATE TABLE IF NOT EXISTS rep_scorecards (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      interview_id TEXT NOT NULL UNIQUE,
      payload_json TEXT NOT NULL,
      generated_by TEXT NOT NULL,
      generated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS rep_generated_reports (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      interview_id TEXT,
      report_type TEXT NOT NULL,
      format TEXT NOT NULL,
      generated_by TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS rep_access_logs (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      report_id TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      action TEXT NOT NULL,
      created_at TEXT NOT NULL
    );

    -- 14. AUDIT SCHEMA
    CREATE TABLE IF NOT EXISTS audit_logs (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL,
      actor_id TEXT NOT NULL,
      actor_email TEXT DEFAULT '',
      action TEXT NOT NULL,
      resource_type TEXT NOT NULL,
      resource_id TEXT NOT NULL,
      correlation_id TEXT NOT NULL,
      metadata_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_audit_org_time ON audit_logs(organization_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS audit_security_events (
      id TEXT PRIMARY KEY,
      organization_id TEXT,
      actor_id TEXT,
      event_type TEXT NOT NULL,
      severity TEXT NOT NULL,
      correlation_id TEXT NOT NULL,
      details_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL
    );

    -- 15. EVENT INFRASTRUCTURE
    CREATE TABLE IF NOT EXISTS evt_outbox_events (
      id TEXT PRIMARY KEY,
      event_name TEXT NOT NULL,
      organization_id TEXT NOT NULL,
      correlation_id TEXT NOT NULL,
      idempotency_key TEXT NOT NULL UNIQUE,
      producer_service TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      attempts INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      processed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS evt_processed_events (
      event_id TEXT PRIMARY KEY,
      consumer_service TEXT NOT NULL,
      processed_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS evt_failed_events (
      id TEXT PRIMARY KEY,
      event_id TEXT NOT NULL,
      consumer_service TEXT NOT NULL,
      error_message TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
`;

let singletonDbPromise: Promise<AppDatabase> | null = null;

export function adaptSchemaForPostgres(sqliteSchema: string): string {
  return sqliteSchema
    .replace(/^\s*PRAGMA\s+[^;]+;\s*$/gim, '')
    .replace(/\bREAL\b/g, 'DOUBLE PRECISION');
}

export async function initializeDatabaseSchema(db: AppDatabase): Promise<void> {
  if (db.dialect === 'postgres') {
    await db.exec(adaptSchemaForPostgres(SCHEMA_SQL));
  } else {
    await db.exec(SCHEMA_SQL);
  }
}

function buildPgPool(databaseUrl: string): pg.Pool {
  let cleanUrl = databaseUrl.trim();
  let isLocal = false;
  try {
    const parsed = new URL(cleanUrl);
    const host = parsed.hostname.toLowerCase();
    isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1';
    parsed.searchParams.delete('sslmode');
    cleanUrl = parsed.toString();
  } catch {
    // Keep original connection string if URL parsing fails
  }

  return new pg.Pool({
    connectionString: cleanUrl,
    max: process.env.VERCEL ? 2 : 10,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 3_000,
    ssl: isLocal ? false : { rejectUnauthorized: false },
  });
}

export async function getDatabase(customPath?: string): Promise<AppDatabase> {
  if (customPath) {
    if (customPath !== ':memory:') {
      fs.mkdirSync(path.dirname(customPath), { recursive: true });
    }
    const raw = new DatabaseSync(customPath);
    const db = new SqliteDatabase(raw);
    await initializeDatabaseSchema(db);
    return db;
  }

  if (!singletonDbPromise) {
    singletonDbPromise = (async () => {
      const cfg = getRuntimeConfig();
      const dbUrl = cfg.databaseUrl || process.env.DATABASE_URL || process.env.POSTGRES_URL || process.env.POSTGRES_URL_NON_POOLING || process.env.SUPABASE_DB_URL;

      if (dbUrl) {
        const pool = buildPgPool(dbUrl);
        const pgDb = new PgClientDatabase(pool, pool);
        await pgDb.get('SELECT 1 AS ok');
        await initializeDatabaseSchema(pgDb);
        return pgDb;
      }

      const dbPath = path.resolve(cfg.sqliteDbPath);
      fs.mkdirSync(path.dirname(dbPath), { recursive: true });
      const raw = new DatabaseSync(dbPath);
      const sqliteDb = new SqliteDatabase(raw);
      await initializeDatabaseSchema(sqliteDb);
      return sqliteDb;
    })().catch((err) => {
      singletonDbPromise = null;
      throw err;
    });
  }

  return singletonDbPromise;
}
