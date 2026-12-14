import { useEffect, useState } from 'react';
import { KeyRound, Mail, ShieldCheck, ArrowRight, Building2, UserCheck } from 'lucide-react';
import { apiFetch, setInMemoryToken } from '../lib/api';
import type { AuthUser } from '../types/app';

interface LoginViewProps {
  onAuthenticated: (user: AuthUser) => void;
}

function slugify(input: string): string {
  return input
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

export function LoginView({ onAuthenticated }: LoginViewProps) {
  const [checkingSetup, setCheckingSetup] = useState(true);
  const [bootstrapError, setBootstrapError] = useState<string | null>(null);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [resendConfigured, setResendConfigured] = useState(false);

  // First-run workspace setup state
  const [setupForm, setSetupForm] = useState({
    organizationName: '',
    organizationSlug: '',
    slugManuallyEdited: false,
    industry: 'Technology',
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    adminFullName: '',
    adminEmail: '',
    adminTitle: 'Platform Administrator',
  });

  // Standard OTP login state
  const [step, setStep] = useState<'email' | 'verify'>('email');
  const [email, setEmail] = useState('');
  const [otp, setOtp] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [mfaRequired, setMfaRequired] = useState(false);
  const [previewOtp, setPreviewOtp] = useState<string | null>(null);
  const [previewNotice, setPreviewNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function loadBootstrapStatus() {
    setCheckingSetup(true);
    setBootstrapError(null);
    apiFetch<{ needsSetup: boolean; resendConfigured: boolean }>('/api/v1/auth/bootstrap-status')
      .then((res) => {
        setNeedsSetup(res.data.needsSetup);
        setResendConfigured(res.data.resendConfigured);
      })
      .catch((err) => {
        setBootstrapError(err instanceof Error ? err.message : 'Unable to reach TalentGrid API server');
      })
      .finally(() => setCheckingSetup(false));
  }

  useEffect(() => {
    loadBootstrapStatus();
  }, []);

  async function handleBootstrap(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const slug = setupForm.organizationSlug || slugify(setupForm.organizationName);
      const res = await apiFetch<{ user: AuthUser; sessionToken: string }>('/api/v1/auth/bootstrap', {
        method: 'POST',
        body: JSON.stringify({
          organizationName: setupForm.organizationName.trim(),
          organizationSlug: slug,
          industry: setupForm.industry.trim() || 'Technology',
          timezone: setupForm.timezone.trim() || 'UTC',
          adminFullName: setupForm.adminFullName.trim(),
          adminEmail: setupForm.adminEmail.trim(),
          adminTitle: setupForm.adminTitle.trim() || 'Platform Administrator',
        }),
      });
      if (res.data.sessionToken) {
        setInMemoryToken(res.data.sessionToken);
      }
      onAuthenticated(res.data.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Workspace initialization failed');
    } finally {
      setLoading(false);
    }
  }

  async function handleRequestOtp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{
        email: string;
        expiresAt: string;
        previewOtp?: string;
        previewNotice?: string;
      }>('/api/v1/auth/request-otp', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      setPreviewOtp(res.data.previewOtp || null);
      setPreviewNotice(res.data.previewNotice || null);
      if (res.data.previewOtp) {
        setOtp(res.data.previewOtp);
      }
      setStep('verify');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to request verification code');
    } finally {
      setLoading(false);
    }
  }

  async function handleVerifyOtp(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await apiFetch<{ user: AuthUser; sessionToken: string }>('/api/v1/auth/verify-otp', {
        method: 'POST',
        body: JSON.stringify({
          email,
          otp,
          ...(totpCode ? { totpCode } : {}),
        }),
      });
      if (res.data.sessionToken) {
        setInMemoryToken(res.data.sessionToken);
      }
      onAuthenticated(res.data.user);
    } catch (err) {
      const apiErr = err as Error & { code?: string };
      if (apiErr.code === 'MFA_REQUIRED') {
        setMfaRequired(true);
      }
      setError(apiErr.message || 'Verification failed');
    } finally {
      setLoading(false);
    }
  }

  if (checkingSetup) {
    return (
      <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
        <div className="text-sm font-medium text-slate-500 dark:text-slate-400">Initializing TalentGrid...</div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
      <div className={`w-full ${needsSetup ? 'max-w-xl' : 'max-w-md'} bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8`}>
        <div className="flex items-center gap-3 mb-7">
          <div className="w-9 h-9 rounded-lg bg-blue-700 text-white font-bold flex items-center justify-center text-sm tracking-tight">
            TG
          </div>
          <div>
            <h1 className="text-lg font-bold text-slate-900 dark:text-slate-100 leading-tight">
              TalentGrid
            </h1>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Enterprise Interview &amp; Assessment Platform
            </p>
          </div>
        </div>

        {bootstrapError ? (
          <div className="space-y-4">
            <div className="p-4 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 space-y-1.5">
              <div className="font-semibold">API Gateway Connection Failed</div>
              <div>{bootstrapError}</div>
            </div>
            <button
              type="button"
              onClick={loadBootstrapStatus}
              className="w-full py-2.5 px-4 bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
            >
              Retry Connection
            </button>
          </div>
        ) : needsSetup ? (
          <>
            <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100 tracking-tight mb-1.5">
              Initialize Workspace
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mb-6 leading-relaxed">
              Create your primary tenant organization and Super Admin account to begin managing jobs, candidates, question banks, and interviews.
            </p>

            {error && (
              <div className="mb-5 p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs font-medium text-red-700 dark:text-red-300">
                {error}
              </div>
            )}

            <form onSubmit={handleBootstrap} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Organization Name
                  </label>
                  <div className="relative">
                    <Building2 className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      required
                      minLength={2}
                      placeholder="Acme Corporation"
                      value={setupForm.organizationName}
                      onChange={(e) => {
                        const nextName = e.target.value;
                        setSetupForm((prev) => ({
                          ...prev,
                          organizationName: nextName,
                          organizationSlug: prev.slugManuallyEdited ? prev.organizationSlug : slugify(nextName),
                        }));
                      }}
                      className="w-full pl-9 pr-3 py-2.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Workspace Slug
                  </label>
                  <input
                    required
                    minLength={2}
                    pattern="[a-z0-9-]+"
                    placeholder="acme-corp"
                    value={setupForm.organizationSlug}
                    onChange={(e) =>
                      setSetupForm((prev) => ({
                        ...prev,
                        organizationSlug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'),
                        slugManuallyEdited: true,
                      }))
                    }
                    className="w-full px-3 py-2.5 text-sm font-mono bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Industry
                  </label>
                  <input
                    required
                    value={setupForm.industry}
                    onChange={(e) => setSetupForm({ ...setupForm, industry: e.target.value })}
                    className="w-full px-3 py-2.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Default Timezone
                  </label>
                  <input
                    required
                    value={setupForm.timezone}
                    onChange={(e) => setSetupForm({ ...setupForm, timezone: e.target.value })}
                    className="w-full px-3 py-2.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
              </div>

              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3.5">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Administrator Full Name
                    </label>
                    <div className="relative">
                      <UserCheck className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        required
                        minLength={2}
                        placeholder="Jane Doe"
                        value={setupForm.adminFullName}
                        onChange={(e) => setSetupForm({ ...setupForm, adminFullName: e.target.value })}
                        className="w-full pl-9 pr-3 py-2.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Title / Role
                    </label>
                    <input
                      value={setupForm.adminTitle}
                      onChange={(e) => setSetupForm({ ...setupForm, adminTitle: e.target.value })}
                      className="w-full px-3 py-2.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Administrator Email
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="email"
                      required
                      placeholder="admin@company.com"
                      value={setupForm.adminEmail}
                      onChange={(e) => setSetupForm({ ...setupForm, adminEmail: e.target.value })}
                      className="w-full pl-10 pr-4 py-2.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                </div>
              </div>

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white text-sm font-semibold rounded-lg flex items-center justify-center gap-2 transition-colors cursor-pointer"
              >
                <span>{loading ? 'Creating Workspace...' : 'Create Organization & Sign In'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>
          </>
        ) : (
          <>
            <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100 tracking-tight mb-2">
              {step === 'email' ? 'Passwordless Sign In' : 'Verify One-Time Code'}
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mb-6 leading-relaxed">
              {step === 'email'
                ? 'Enter your corporate or candidate email to receive a single-use 6-digit verification code.'
                : `Enter the 6-digit verification code dispatched to ${email}.`}
            </p>

            {error && (
              <div className="mb-5 p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs font-medium text-red-700 dark:text-red-300">
                {error}
              </div>
            )}

            {previewOtp && step === 'verify' && (
              <div className="mb-5 p-4 rounded-lg bg-blue-50 dark:bg-blue-950/40 border border-blue-200 dark:border-blue-900">
                <div className="text-xs font-semibold text-blue-900 dark:text-blue-200 mb-1">
                  Sandbox Email Preview (Resend API Key Not Set)
                </div>
                <p className="text-xs text-blue-800 dark:text-blue-300 mb-2">{previewNotice}</p>
                <div className="font-mono text-lg font-bold tracking-widest text-blue-700 dark:text-blue-300 tabular-nums">
                  {previewOtp}
                </div>
              </div>
            )}

            {step === 'email' ? (
              <form onSubmit={handleRequestOtp} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    Work or Candidate Email
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="name@organization.com"
                      className="w-full pl-10 pr-4 py-2.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={loading}
                  className="w-full py-2.5 px-4 bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white text-sm font-semibold rounded-lg flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <span>{loading ? 'Dispatching OTP...' : 'Send Verification Code'}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </form>
            ) : (
              <form onSubmit={handleVerifyOtp} className="space-y-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                    6-Digit Email OTP
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required
                      maxLength={6}
                      pattern="\d{6}"
                      value={otp}
                      onChange={(e) => setOtp(e.target.value)}
                      placeholder="000000"
                      className="w-full pl-10 pr-4 py-2.5 font-mono text-base tracking-widest bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600 tabular-nums"
                    />
                  </div>
                </div>

                {mfaRequired && (
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1.5">
                      Authenticator App TOTP Code
                    </label>
                    <input
                      type="text"
                      required
                      maxLength={6}
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value)}
                      placeholder="6-digit MFA code"
                      className="w-full px-3.5 py-2.5 font-mono text-base tracking-widest bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600 tabular-nums"
                    />
                  </div>
                )}

                <div className="flex items-center gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      setStep('email');
                      setError(null);
                    }}
                    className="py-2.5 px-4 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 text-sm font-medium rounded-lg hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                  >
                    Back
                  </button>
                  <button
                    type="submit"
                    disabled={loading}
                    className="flex-1 py-2.5 px-4 bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white text-sm font-semibold rounded-lg transition-colors cursor-pointer"
                  >
                    {loading ? 'Verifying...' : 'Verify & Sign In'}
                  </button>
                </div>
              </form>
            )}
          </>
        )}

        <div className="mt-8 pt-5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
          <span className="flex items-center gap-1.5">
            <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
            SHA-256 Single-Use OTP
          </span>
          <span>{resendConfigured ? 'Resend Live Delivery' : 'Sandbox Preview Delivery'}</span>
        </div>
      </div>
    </div>
  );
}
