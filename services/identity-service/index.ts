import crypto from 'node:crypto';
import type express from 'express';
import type { AppDatabase } from '../../database/runtime-db.ts';
import { DEFAULT_GRADING_SCALE, getRuntimeConfig, ROLE_PERMISSION_DEFAULTS } from '../../packages/configuration/index.ts';
import {
  buildTotpUri,
  generateNumericOtp,
  generateOpaqueToken,
  generateTotpSecret,
  hashOtp,
  hashToken,
  verifyOtpHash,
  verifyTotpCode,
} from '../../packages/security/index.ts';
import {
  BootstrapSetupSchema,
  RequestOtpSchema,
  SwitchOrgSchema,
  UpdateProfileSchema,
  VerifyOtpSchema,
} from '../../packages/validation/index.ts';
import {
  appendAuditLog,
  appendSecurityEvent,
  createServiceRouter,
  sendError,
  sendOk,
  writeOutboxEvent,
  type GatewayRequest,
} from '../../packages/api-client/service-kit.ts';
import type { AuthenticatedContext, PermissionCode, RoleCode } from '../../packages/shared-types/index.ts';
import { dispatchTransactionalEmail } from '../notification-service/index.ts';

export const SESSION_COOKIE_NAME = 'tg_session';

export async function buildAuthContext(db: AppDatabase, sessionToken: string): Promise<AuthenticatedContext | null> {
  if (!sessionToken) return null;
  const tokenHash = hashToken(sessionToken);
  const session = await db.get<{
    session_id: string;
    user_id: string;
    active_organization_id: string;
    expires_at: string;
    revoked_at: string | null;
    email: string;
    full_name: string;
    is_active: number;
    is_super_admin: number;
  }>(
    `SELECT s.id as session_id, s.user_id, s.active_organization_id, s.expires_at, s.revoked_at,
            u.email, u.full_name, u.is_active, u.is_super_admin
     FROM identity_sessions s
     JOIN identity_users u ON u.id = s.user_id
     WHERE s.token_hash = ?`,
    tokenHash,
  );

  if (!session || session.revoked_at || !session.is_active) return null;
  if (new Date(session.expires_at).getTime() <= Date.now()) return null;

  const membershipsRaw = await db.all<{
    organization_id: string;
    role_code: RoleCode;
    organization_name: string;
    organization_slug: string;
    org_active: number;
    department_name: string | null;
  }>(
    `SELECT m.organization_id, m.role_code, o.name as organization_name, o.slug as organization_slug,
            o.is_active as org_active, d.name as department_name
     FROM org_memberships m
     JOIN org_organizations o ON o.id = m.organization_id
     LEFT JOIN org_departments d ON d.id = m.department_id
     WHERE m.user_id = ? AND m.is_active = 1`,
    session.user_id,
  );

  if (membershipsRaw.length === 0 && !session.is_super_admin) return null;

  const activeMembership =
    membershipsRaw.find((m) => m.organization_id === session.active_organization_id) || membershipsRaw[0];

  const activeOrgId = activeMembership?.organization_id || session.active_organization_id;
  const orgRow = await db.get<{ id: string; name: string; is_active: number }>(
    'SELECT id, name, is_active FROM org_organizations WHERE id = ?',
    activeOrgId,
  );

  if (!orgRow || (!orgRow.is_active && !session.is_super_admin)) return null;

  const roleCode = session.is_super_admin
    ? ('SUPER_ADMIN' as RoleCode)
    : activeMembership?.role_code || ('INTERVIEWER' as RoleCode);

  const dbPerms = await db.all<{ permission_code: PermissionCode }>(
    `SELECT rp.permission_code
     FROM authz_role_permissions rp
     JOIN authz_roles r ON r.id = rp.role_id
     WHERE r.code = ? AND (r.organization_id IS NULL OR r.organization_id = ?)`,
    roleCode,
    activeOrgId,
  );

  const permissions =
    dbPerms.length > 0
      ? Array.from(new Set(dbPerms.map((p) => p.permission_code)))
      : ROLE_PERMISSION_DEFAULTS[roleCode] || [];

  const mfaRow = await db.get<{ is_enabled: number }>(
    'SELECT is_enabled FROM identity_mfa_configurations WHERE user_id = ?',
    session.user_id,
  );

  return {
    userId: session.user_id,
    email: session.email,
    fullName: session.full_name,
    sessionId: session.session_id,
    organizationId: activeOrgId,
    organizationName: orgRow.name,
    roleCode,
    permissions,
    isSuperAdmin: Boolean(session.is_super_admin),
    mfaEnabled: Boolean(mfaRow?.is_enabled),
    memberships: membershipsRaw.map((m) => ({
      organizationId: m.organization_id,
      organizationName: m.organization_name,
      organizationSlug: m.organization_slug,
      roleCode: m.role_code,
      roleName: m.role_code.replace(/_/g, ' '),
      departmentName: m.department_name || undefined,
    })),
  };
}

export function setSessionCookie(res: express.Response, token: string, maxAgeMs: number) {
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    partitioned: true,
    maxAge: maxAgeMs,
    path: '/',
  });
}

export function createIdentityRouter(db: AppDatabase) {
  const router = createServiceRouter();
  const svc = 'identity-service';

  router.get('/health', (_req, res) => {
    res.json({ service: svc, status: 'healthy', schema: 'identity' });
  });

  // Public check: whether first-time workspace setup is needed
  router.get('/bootstrap-status', async (req: GatewayRequest, res) => {
    const orgRow = await db.get<{ cnt: number }>('SELECT COUNT(*) as cnt FROM org_organizations');
    const userRow = await db.get<{ cnt: number }>('SELECT COUNT(*) as cnt FROM identity_users');
    const orgCount = Number(orgRow?.cnt ?? 0);
    const userCount = Number(userRow?.cnt ?? 0);
    return sendOk(res, req, svc, {
      needsSetup: orgCount === 0 || userCount === 0,
      resendConfigured: Boolean(getRuntimeConfig().resendApiKey),
    });
  });

  // First-time platform & organization bootstrap (only allowed when database has zero users/orgs)
  router.post('/bootstrap', async (req: GatewayRequest, res) => {
    const orgRow = await db.get<{ cnt: number }>('SELECT COUNT(*) as cnt FROM org_organizations');
    const userRow = await db.get<{ cnt: number }>('SELECT COUNT(*) as cnt FROM identity_users');
    if (Number(orgRow?.cnt ?? 0) > 0 && Number(userRow?.cnt ?? 0) > 0) {
      return sendError(res, req, svc, 409, 'ALREADY_BOOTSTRAPPED', 'Platform is already initialized. Sign in with your email OTP.');
    }

    const parsed = BootstrapSetupSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'Invalid setup payload', parsed.error.flatten());
    }

    const d = parsed.data;
    const cfg = getRuntimeConfig();
    const now = new Date().toISOString();
    const orgId = `org_${crypto.randomUUID().slice(0, 8)}`;
    const userId = `usr_${crypto.randomUUID().slice(0, 8)}`;
    const logoText = d.organizationName
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() || '')
      .join('');

    await db.transaction(async (tx) => {
      await tx.run(
        `INSERT INTO org_organizations (id, name, slug, industry, primary_color, logo_text, timezone, is_active, data_retention_days, created_at, updated_at)
         VALUES (?, ?, ?, ?, '#1D4ED8', ?, ?, 1, 365, ?, ?)`,
        orgId,
        d.organizationName,
        d.organizationSlug,
        d.industry,
        logoText || 'ORG',
        d.timezone,
        now,
        now,
      );

      await tx.run(
        `INSERT INTO org_settings (organization_id, grading_scale_json, blind_panel_evaluation, recording_enabled, otp_expiry_minutes, updated_at)
         VALUES (?, ?, 0, 0, ?, ?)`,
        orgId,
        JSON.stringify(DEFAULT_GRADING_SCALE),
        cfg.otpExpiryMinutes,
        now,
      );

      await tx.run(
        `INSERT INTO identity_users (id, email, full_name, title, timezone, is_active, is_super_admin, last_login_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, 1, 1, ?, ?, ?)`,
        userId,
        d.adminEmail,
        d.adminFullName,
        d.adminTitle,
        d.timezone,
        now,
        now,
        now,
      );

      await tx.run(
        `INSERT INTO org_memberships (id, organization_id, user_id, role_code, is_active, created_at)
         VALUES (?, ?, ?, 'SUPER_ADMIN', 1, ?)`,
        `mem_${crypto.randomUUID().slice(0, 8)}`,
        orgId,
        userId,
        now,
      );
    });

    const rawSessionToken = generateOpaqueToken(32);
    const tokenHash = hashToken(rawSessionToken);
    const maxAgeMs = cfg.sessionExpiryHours * 3600 * 1000;
    const sessionExpiresAt = new Date(Date.now() + maxAgeMs).toISOString();
    const sessionId = `ses_${crypto.randomUUID()}`;

    await db.run(
      `INSERT INTO identity_sessions (id, user_id, active_organization_id, token_hash, user_agent, ip_address, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      sessionId,
      userId,
      orgId,
      tokenHash,
      req.get('user-agent') || '',
      req.ip || '',
      sessionExpiresAt,
      now,
    );

    await appendAuditLog(db, {
      organizationId: orgId,
      actorId: userId,
      actorEmail: d.adminEmail,
      action: 'platform.bootstrapped',
      resourceType: 'organization',
      resourceId: orgId,
      correlationId: req.correlationId || 'cor_unknown',
      metadata: { organizationName: d.organizationName },
    });

    setSessionCookie(res, rawSessionToken, maxAgeMs);
    const authContext = await buildAuthContext(db, rawSessionToken);
    return sendOk(res, req, svc, { user: authContext, sessionToken: rawSessionToken, expiresAt: sessionExpiresAt }, undefined, 201);
  });

  router.post('/request-otp', async (req: GatewayRequest, res) => {
    const parsed = RequestOtpSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'Valid email is required', parsed.error.flatten());
    }

    const { email } = parsed.data;
    const cfg = getRuntimeConfig();
    let user = await db.get<{ id: string; email: string; full_name: string; is_active: number }>(
      'SELECT id, email, full_name, is_active FROM identity_users WHERE email = ?',
      email,
    );

    if (!user) {
      const cand = await db.get<{ organization_id: string; full_name: string }>(
        'SELECT organization_id, full_name FROM cand_candidates WHERE email = ? AND deleted_at IS NULL LIMIT 1',
        email,
      );
      if (cand) {
        const uid = `usr_${crypto.randomUUID().slice(0, 8)}`;
        const now = new Date().toISOString();
        await db.run(
          `INSERT INTO identity_users (id, email, full_name, title, timezone, is_active, is_super_admin, created_at, updated_at)
           VALUES (?, ?, ?, 'Candidate', 'UTC', 1, 0, ?, ?)`,
          uid,
          email,
          cand.full_name,
          now,
          now,
        );
        await db.run(
          `INSERT OR IGNORE INTO org_memberships (id, organization_id, user_id, role_code, is_active, created_at)
           VALUES (?, ?, ?, 'CANDIDATE', 1, ?)`,
          `mem_${crypto.randomUUID().slice(0, 8)}`,
          cand.organization_id,
          uid,
          now,
        );
        user = await db.get<{ id: string; email: string; full_name: string; is_active: number }>(
          'SELECT id, email, full_name, is_active FROM identity_users WHERE email = ?',
          email,
        );
      }
    }

    if (!user || !user.is_active) {
      await appendSecurityEvent(db, {
        eventType: 'auth.otp_rejected_unknown_or_inactive',
        severity: 'warning',
        correlationId: req.correlationId || 'cor_unknown',
        details: { email },
      });
      return sendError(res, req, svc, 404, 'USER_NOT_FOUND', 'No active account found for this email address.');
    }

    // Cooldown check
    const recent = await db.get<{ created_at: string }>(
      'SELECT created_at FROM identity_otp_requests WHERE email = ? ORDER BY created_at DESC LIMIT 1',
      email,
    );

    if (recent) {
      const elapsedSec = (Date.now() - new Date(recent.created_at).getTime()) / 1000;
      if (elapsedSec < cfg.otpCooldownSeconds && process.env.NODE_ENV !== 'test') {
        const waitSec = Math.ceil(cfg.otpCooldownSeconds - elapsedSec);
        return sendError(res, req, svc, 429, 'OTP_COOLDOWN', `Please wait ${waitSec}s before requesting another code.`);
      }
    }

    const otp = generateNumericOtp(6);
    const { hash, salt } = hashOtp(otp);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + cfg.otpExpiryMinutes * 60 * 1000).toISOString();

    await db.run(
      `INSERT INTO identity_otp_requests (id, email, otp_hash, otp_salt, expires_at, attempts, max_attempts, created_at)
       VALUES (?, ?, ?, ?, ?, 0, ?, ?)`,
      `otp_${crypto.randomUUID()}`,
      email,
      hash,
      salt,
      expiresAt,
      cfg.otpMaxAttempts,
      now.toISOString(),
    );

    const membership = await db.get<{ organization_id: string }>(
      'SELECT organization_id FROM org_memberships WHERE user_id = ? LIMIT 1',
      user.id,
    );
    const orgId = membership?.organization_id || 'org_apex';

    const delivery = await dispatchTransactionalEmail(db, {
      organizationId: orgId,
      recipientUserId: user.id,
      recipientEmail: email,
      eventType: 'LOGIN_OTP',
      subject: 'Your TalentGrid Verification Code',
      bodyText: `Your one-time verification code is ${otp}. It expires in ${cfg.otpExpiryMinutes} minutes.`,
      correlationId: req.correlationId || 'cor_unknown',
    });

    await appendAuditLog(db, {
      organizationId: orgId,
      actorId: user.id,
      actorEmail: email,
      action: 'auth.otp_requested',
      resourceType: 'otp_request',
      resourceId: email,
      correlationId: req.correlationId || 'cor_unknown',
    });

    await writeOutboxEvent(db, {
      eventName: 'identity.otp_requested',
      organizationId: orgId,
      correlationId: req.correlationId || 'cor_unknown',
      producerService: svc,
      payload: { userId: user.id, deliveryStatus: delivery.status },
    });

    return sendOk(res, req, svc, {
      email,
      expiresAt,
      cooldownSeconds: cfg.otpCooldownSeconds,
      deliveryProvider: delivery.provider,
      ...(cfg.resendApiKey ? {} : { previewOtp: otp, previewNotice: 'RESEND_API_KEY not set — preview verification code provided for sandbox testing.' }),
    });
  });

  router.post('/verify-otp', async (req: GatewayRequest, res) => {
    const parsed = VerifyOtpSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'Invalid OTP verification payload', parsed.error.flatten());
    }

    const { email, otp, totpCode, organizationId } = parsed.data;
    const cfg = getRuntimeConfig();

    const user = await db.get<{ id: string; email: string; full_name: string; is_active: number; is_super_admin: number }>(
      'SELECT id, email, full_name, is_active, is_super_admin FROM identity_users WHERE email = ?',
      email,
    );
    if (!user || !user.is_active) {
      return sendError(res, req, svc, 401, 'INVALID_ACCOUNT', 'Account inactive or not found');
    }

    const otpRow = await db.get<{
      id: string;
      otp_hash: string;
      otp_salt: string;
      expires_at: string;
      attempts: number;
      max_attempts: number;
      used_at: string | null;
    }>(
      `SELECT id, otp_hash, otp_salt, expires_at, attempts, max_attempts, used_at
       FROM identity_otp_requests WHERE email = ? ORDER BY created_at DESC LIMIT 1`,
      email,
    );

    const recordLogin = async (status: string, reason = '') => {
      await db.run(
        `INSERT INTO identity_login_history (id, user_id, email, organization_id, status, ip_address, user_agent, failure_reason, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        `lh_${crypto.randomUUID()}`,
        user.id,
        email,
        organizationId || null,
        status,
        req.ip || '',
        req.get('user-agent') || '',
        reason,
        new Date().toISOString(),
      );
    };

    if (!otpRow || otpRow.used_at) {
      await recordLogin('failed', 'No active OTP');
      return sendError(res, req, svc, 401, 'OTP_INVALID', 'No active verification code found. Request a new code.');
    }

    if (new Date(otpRow.expires_at).getTime() <= Date.now()) {
      await recordLogin('failed', 'OTP expired');
      return sendError(res, req, svc, 401, 'OTP_EXPIRED', 'Verification code has expired. Request a new code.');
    }

    if (otpRow.attempts >= otpRow.max_attempts) {
      await recordLogin('failed', 'Max OTP attempts exceeded');
      await appendSecurityEvent(db, {
        actorId: user.id,
        eventType: 'auth.otp_max_attempts_locked',
        severity: 'high',
        correlationId: req.correlationId || 'cor_unknown',
        details: { email },
      });
      return sendError(res, req, svc, 429, 'OTP_LOCKED', 'Maximum verification attempts exceeded. Request a new code.');
    }

    if (!verifyOtpHash(otp, otpRow.otp_salt, otpRow.otp_hash)) {
      await db.run('UPDATE identity_otp_requests SET attempts = attempts + 1 WHERE id = ?', otpRow.id);
      await recordLogin('failed', 'Invalid OTP code');
      return sendError(res, req, svc, 401, 'OTP_MISMATCH', 'Incorrect verification code.');
    }

    // Check optional TOTP MFA
    const mfa = await db.get<{ totp_secret: string; is_enabled: number }>(
      'SELECT totp_secret, is_enabled FROM identity_mfa_configurations WHERE user_id = ?',
      user.id,
    );

    if (mfa?.is_enabled) {
      if (!totpCode) {
        return sendError(res, req, svc, 403, 'MFA_REQUIRED', 'TOTP authenticator 6-digit code is required.', { mfaRequired: true });
      }
      if (!verifyTotpCode(mfa.totp_secret, totpCode)) {
        await recordLogin('failed', 'Invalid TOTP MFA code');
        return sendError(res, req, svc, 401, 'MFA_INVALID', 'Invalid TOTP authenticator code.');
      }
    }

    // Mark OTP single-use
    const now = new Date().toISOString();
    await db.run('UPDATE identity_otp_requests SET used_at = ? WHERE id = ?', now, otpRow.id);

    // Resolve organization membership
    const memberships = await db.all<{ organization_id: string }>(
      'SELECT organization_id FROM org_memberships WHERE user_id = ? AND is_active = 1',
      user.id,
    );
    const activeOrgId =
      (organizationId && memberships.some((m) => m.organization_id === organizationId) ? organizationId : null) ||
      memberships[0]?.organization_id ||
      'org_apex';

    const rawSessionToken = generateOpaqueToken(32);
    const tokenHash = hashToken(rawSessionToken);
    const maxAgeMs = cfg.sessionExpiryHours * 3600 * 1000;
    const sessionExpiresAt = new Date(Date.now() + maxAgeMs).toISOString();
    const sessionId = `ses_${crypto.randomUUID()}`;

    await db.run(
      `INSERT INTO identity_sessions (id, user_id, active_organization_id, token_hash, user_agent, ip_address, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      sessionId,
      user.id,
      activeOrgId,
      tokenHash,
      req.get('user-agent') || '',
      req.ip || '',
      sessionExpiresAt,
      now,
    );

    await db.run('UPDATE identity_users SET last_login_at = ?, updated_at = ? WHERE id = ?', now, now, user.id);
    await recordLogin('success');

    await appendAuditLog(db, {
      organizationId: activeOrgId,
      actorId: user.id,
      actorEmail: email,
      action: 'auth.login_success',
      resourceType: 'session',
      resourceId: sessionId,
      correlationId: req.correlationId || 'cor_unknown',
    });

    await writeOutboxEvent(db, {
      eventName: 'identity.user_authenticated',
      organizationId: activeOrgId,
      correlationId: req.correlationId || 'cor_unknown',
      producerService: svc,
      payload: { userId: user.id, sessionId },
    });

    setSessionCookie(res, rawSessionToken, maxAgeMs);
    const authContext = await buildAuthContext(db, rawSessionToken);
    return sendOk(res, req, svc, { user: authContext, sessionToken: rawSessionToken, expiresAt: sessionExpiresAt });
  });

  router.get('/me', async (req: GatewayRequest, res) => {
    if (!req.authContext) {
      return sendError(res, req, svc, 401, 'UNAUTHORIZED', 'Not authenticated');
    }
    const loginHistory = await db.all(
      'SELECT id, status, ip_address, user_agent, failure_reason, created_at FROM identity_login_history WHERE user_id = ? ORDER BY created_at DESC LIMIT 15',
      req.authContext.userId,
    );
    return sendOk(res, req, svc, { user: req.authContext, loginHistory });
  });

  router.patch('/profile', async (req: GatewayRequest, res) => {
    const ctx = req.authContext;
    if (!ctx) return sendError(res, req, svc, 401, 'UNAUTHORIZED', 'Authentication required');

    const parsed = UpdateProfileSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'Invalid profile payload', parsed.error.flatten());
    }

    const d = parsed.data;
    const now = new Date().toISOString();
    await db.run(
      `UPDATE identity_users SET
        full_name = COALESCE(?, full_name),
        title = COALESCE(?, title),
        timezone = COALESCE(?, timezone),
        updated_at = ?
       WHERE id = ?`,
      d.fullName ?? null,
      d.title ?? null,
      d.timezone ?? null,
      now,
      ctx.userId,
    );

    await appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'auth.profile_updated',
      resourceType: 'user',
      resourceId: ctx.userId,
      correlationId: req.correlationId || 'cor_unknown',
    });

    const token =
      req.cookies?.[SESSION_COOKIE_NAME] ||
      (req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7).trim() : '');
    const updated = token ? await buildAuthContext(db, token) : ctx;
    return sendOk(res, req, svc, { user: updated });
  });

  router.post('/switch-organization', async (req: GatewayRequest, res) => {
    const ctx = req.authContext;
    if (!ctx) return sendError(res, req, svc, 401, 'UNAUTHORIZED', 'Authentication required');

    const parsed = SwitchOrgSchema.safeParse(req.body);
    if (!parsed.success) {
      return sendError(res, req, svc, 400, 'VALIDATION_ERROR', 'organizationId is required');
    }

    const { organizationId } = parsed.data;
    const allowed = ctx.isSuperAdmin || ctx.memberships.some((m) => m.organizationId === organizationId);
    if (!allowed) {
      return sendError(res, req, svc, 403, 'FORBIDDEN', 'You do not belong to the requested organization');
    }

    await db.run('UPDATE identity_sessions SET active_organization_id = ? WHERE id = ?', organizationId, ctx.sessionId);
    await appendAuditLog(db, {
      organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'auth.organization_switched',
      resourceType: 'organization',
      resourceId: organizationId,
      correlationId: req.correlationId || 'cor_unknown',
    });

    const token =
      req.cookies?.[SESSION_COOKIE_NAME] ||
      (req.headers.authorization?.startsWith('Bearer ') ? req.headers.authorization.slice(7).trim() : '');
    const updated = token ? await buildAuthContext(db, token) : null;
    return sendOk(res, req, svc, { user: updated });
  });

  router.post('/mfa/enroll', async (req: GatewayRequest, res) => {
    const ctx = req.authContext;
    if (!ctx) return sendError(res, req, svc, 401, 'UNAUTHORIZED', 'Authentication required');

    const secret = generateTotpSecret();
    const now = new Date().toISOString();
    await db.run(
      `INSERT INTO identity_mfa_configurations (user_id, totp_secret, is_enabled, created_at)
       VALUES (?, ?, 0, ?)
       ON CONFLICT(user_id) DO UPDATE SET totp_secret = excluded.totp_secret, is_enabled = 0`,
      ctx.userId,
      secret,
      now,
    );

    return sendOk(res, req, svc, {
      secret,
      otpauthUri: buildTotpUri(ctx.email, secret),
    });
  });

  router.post('/mfa/verify-enroll', async (req: GatewayRequest, res) => {
    const ctx = req.authContext;
    if (!ctx) return sendError(res, req, svc, 401, 'UNAUTHORIZED', 'Authentication required');
    const code = String((req.body as { code?: string })?.code || '');
    const mfa = await db.get<{ totp_secret: string }>(
      'SELECT totp_secret FROM identity_mfa_configurations WHERE user_id = ?',
      ctx.userId,
    );

    if (!mfa || !verifyTotpCode(mfa.totp_secret, code)) {
      return sendError(res, req, svc, 400, 'MFA_INVALID', 'Invalid 6-digit TOTP authenticator code');
    }

    const now = new Date().toISOString();
    await db.run('UPDATE identity_mfa_configurations SET is_enabled = 1, verified_at = ? WHERE user_id = ?', now, ctx.userId);
    await appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'auth.mfa_enabled',
      resourceType: 'user',
      resourceId: ctx.userId,
      correlationId: req.correlationId || 'cor_unknown',
    });
    return sendOk(res, req, svc, { mfaEnabled: true });
  });

  router.post('/mfa/disable', async (req: GatewayRequest, res) => {
    const ctx = req.authContext;
    if (!ctx) return sendError(res, req, svc, 401, 'UNAUTHORIZED', 'Authentication required');
    await db.run('UPDATE identity_mfa_configurations SET is_enabled = 0 WHERE user_id = ?', ctx.userId);
    return sendOk(res, req, svc, { mfaEnabled: false });
  });

  router.post('/logout', async (req: GatewayRequest, res) => {
    const ctx = req.authContext;
    const allSessions = Boolean((req.body as { allSessions?: boolean })?.allSessions);
    if (ctx) {
      if (allSessions) {
        await db.run(
          'UPDATE identity_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL',
          new Date().toISOString(),
          ctx.userId,
        );
      } else {
        await db.run('UPDATE identity_sessions SET revoked_at = ? WHERE id = ?', new Date().toISOString(), ctx.sessionId);
      }
      await appendAuditLog(db, {
        organizationId: ctx.organizationId,
        actorId: ctx.userId,
        actorEmail: ctx.email,
        action: allSessions ? 'auth.logout_all_devices' : 'auth.logout',
        resourceType: 'session',
        resourceId: ctx.sessionId,
        correlationId: req.correlationId || 'cor_unknown',
      });
    }
    res.clearCookie(SESSION_COOKIE_NAME, { path: '/', sameSite: 'none', secure: true });
    return sendOk(res, req, svc, { loggedOut: true, allSessions });
  });

  router.post('/logout-all', async (req: GatewayRequest, res) => {
    const ctx = req.authContext;
    if (!ctx) return sendError(res, req, svc, 401, 'UNAUTHORIZED', 'Authentication required');
    await db.run(
      'UPDATE identity_sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL',
      new Date().toISOString(),
      ctx.userId,
    );
    await appendAuditLog(db, {
      organizationId: ctx.organizationId,
      actorId: ctx.userId,
      actorEmail: ctx.email,
      action: 'auth.logout_all_devices',
      resourceType: 'user',
      resourceId: ctx.userId,
      correlationId: req.correlationId || 'cor_unknown',
    });
    res.clearCookie(SESSION_COOKIE_NAME, { path: '/', sameSite: 'none', secure: true });
    return sendOk(res, req, svc, { loggedOutAll: true });
  });

  return router;
}
