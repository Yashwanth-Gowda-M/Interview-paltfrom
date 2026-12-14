import { useEffect, useState } from 'react';
import { KeyRound, Mail, ShieldCheck, ArrowRight, CheckCircle2, Building2 } from 'lucide-react';
import { apiFetch, setInMemoryToken } from '../lib/api';
import type { AuthUser } from '../types/app';

interface DirectoryAccount {
  email: string;
  full_name: string;
  title: string;
  role_code: string;
  organization_name: string;
}

interface LoginViewProps {
  onAuthenticated: (user: AuthUser) => void;
}

export function LoginView({ onAuthenticated }: LoginViewProps) {
  const [step, setStep] = useState<'email' | 'verify'>('email');
  const [email, setEmail] = useState('interviewer@apexcloud.io');
  const [otp, setOtp] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [mfaRequired, setMfaRequired] = useState(false);
  const [previewOtp, setPreviewOtp] = useState<string | null>(null);
  const [previewNotice, setPreviewNotice] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<DirectoryAccount[]>([]);
  const [resendConfigured, setResendConfigured] = useState(false);

  useEffect(() => {
    apiFetch<{ accounts: DirectoryAccount[]; resendConfigured: boolean }>('/api/v1/auth/accounts-directory')
      .then((res) => {
        setAccounts(res.data.accounts);
        setResendConfigured(res.data.resendConfigured);
      })
      .catch(() => {});
  }, []);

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

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex items-center justify-center p-6">
      <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        {/* Left Auth Card */}
        <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 flex flex-col justify-between">
          <div>
            <div className="flex items-center gap-3 mb-8">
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

            <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100 tracking-tight mb-2">
              {step === 'email' ? 'Passwordless Sign In' : 'Verify One-Time Code'}
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400 mb-6 leading-relaxed">
              {step === 'email'
                ? 'Enter your corporate or candidate email to receive a single-use 6-digit verification code via Resend.'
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
          </div>

          <div className="mt-8 pt-5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              SHA-256 Hashed Single-Use OTP
            </span>
            <span>{resendConfigured ? 'Resend Live Delivery' : 'Sandbox Preview Delivery'}</span>
          </div>
        </div>

        {/* Right Role Directory for Multi-Tenant RBAC Testing */}
        <div className="lg:col-span-6 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 flex flex-col">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h3 className="text-base font-bold text-slate-900 dark:text-slate-100">
                Workspace Account Directory
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Select any role below to inspect RBAC permissions and multi-tenant isolation
              </p>
            </div>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800 overflow-y-auto max-h-[420px] pr-1">
            {accounts.map((acc) => {
              const selected = acc.email === email;
              return (
                <button
                  key={`${acc.email}-${acc.organization_name}`}
                  type="button"
                  onClick={() => {
                    setEmail(acc.email);
                    setStep('email');
                    setError(null);
                  }}
                  className={`w-full text-left py-3 px-3 rounded-lg transition-colors flex items-center justify-between gap-3 cursor-pointer ${
                    selected
                      ? 'bg-blue-50 dark:bg-blue-950/40'
                      : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {acc.full_name}
                      </span>
                      <span className="text-xs font-medium text-blue-700 dark:text-blue-400">
                        {acc.role_code.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 truncate mt-0.5 flex items-center gap-1.5">
                      <span className="font-mono">{acc.email}</span>
                      <span aria-hidden="true">·</span>
                      <span className="inline-flex items-center gap-1">
                        <Building2 className="w-3 h-3" />
                        {acc.organization_name}
                      </span>
                    </div>
                  </div>
                  {selected && <CheckCircle2 className="w-4 h-4 text-blue-700 dark:text-blue-400 shrink-0" />}
                </button>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
