import { useEffect, useState } from 'react';
import { Printer, Download, Play, CheckCircle2, XCircle, Unlock, Gavel } from 'lucide-react';
import { apiFetch, downloadAuthorizedFile } from '../lib/api';
import type { AuthUser } from '../types/app';

interface ToastFn {
  (type: 'success' | 'error' | 'info', title: string, message?: string): void;
}

export function ScorecardsAndDecisionsView({
  user,
  toast,
  initialInterviewId,
  mode = 'scorecards',
}: {
  user: AuthUser;
  toast: ToastFn;
  initialInterviewId?: string;
  mode?: 'assessments' | 'scorecards' | 'decisions' | 'reports';
}) {
  const [list, setList] = useState<Array<Record<string, unknown>>>([]);
  const [selectedId, setSelectedId] = useState<string>(initialInterviewId || '');
  const [scorecard, setScorecard] = useState<Record<string, unknown> | null>(null);
  const [assessmentsData, setAssessmentsData] = useState<{ scorecards: Array<Record<string, unknown>>; blindHidden: boolean } | null>(null);
  const [decisionForm, setDecisionForm] = useState({
    decision: 'Selected',
    remarks: '',
    overrideReason: '',
    notifyCandidate: true,
  });

  const loadList = () => {
    apiFetch<{ scorecards: Array<Record<string, unknown>> }>('/api/v1/reports/scorecards')
      .then((r) => {
        setList(r.data.scorecards);
        if (!selectedId && r.data.scorecards.length > 0) {
          const done = r.data.scorecards.find((s) => s.eligibility_status) || r.data.scorecards[0];
          setSelectedId(String(done.interview_id));
        }
      })
      .catch((err) => toast('error', 'Failed to load scorecards', err.message));
  };

  const loadDetail = (ivId: string) => {
    if (!ivId) return;
    apiFetch<{ scorecard: Record<string, unknown> }>(`/api/v1/reports/scorecards/${ivId}`)
      .then((r) => setScorecard(r.data.scorecard))
      .catch(() => setScorecard(null));
    if (user.permissions.includes('assessment:read')) {
      apiFetch<{ scorecards: Array<Record<string, unknown>>; blindHidden: boolean }>(`/api/v1/assessments/${ivId}`)
        .then((r) => setAssessmentsData(r.data))
        .catch(() => {});
    }
  };

  useEffect(() => {
    loadList();
  }, [user.organizationId]);

  useEffect(() => {
    if (initialInterviewId) setSelectedId(initialInterviewId);
  }, [initialInterviewId]);

  useEffect(() => {
    if (selectedId) loadDetail(selectedId);
  }, [selectedId]);

  async function runAutomatedEvaluation(ivId: string) {
    try {
      const res = await apiFetch<{ result: { eligibilityStatus: string; weightedPercentage: number } }>(
        `/api/v1/evaluations/${ivId}/run`,
        { method: 'POST', body: JSON.stringify({}) },
      );
      toast('success', `Automated Eligibility: ${res.data.result.eligibilityStatus}`, `Weighted Score: ${res.data.result.weightedPercentage}%`);
      loadList();
      loadDetail(ivId);
    } catch (err) {
      toast('error', 'Evaluation failed', err instanceof Error ? err.message : undefined);
    }
  }

  async function reopenAssessment(ivId: string, interviewerId: string) {
    try {
      await apiFetch(`/api/v1/assessments/${ivId}/reopen`, {
        method: 'POST',
        body: JSON.stringify({ interviewerId, reason: 'Authorized Hiring Manager reopen' }),
      });
      toast('success', 'Assessment reopened for editing');
      loadDetail(ivId);
    } catch (err) {
      toast('error', 'Reopen failed', err instanceof Error ? err.message : undefined);
    }
  }

  async function submitDecision(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedId) return;
    try {
      await apiFetch(`/api/v1/evaluations/${selectedId}/decision`, {
        method: 'POST',
        body: JSON.stringify(decisionForm),
      });
      toast('success', `Hiring decision saved: ${decisionForm.decision}`);
      loadList();
      loadDetail(selectedId);
    } catch (err) {
      toast('error', 'Decision error', err instanceof Error ? err.message : undefined);
    }
  }

  const iv = scorecard?.interview as Record<string, unknown> | undefined;
  const org = scorecard?.organization as Record<string, unknown> | undefined;
  const evalRes = scorecard?.evaluationResult as Record<string, unknown> | null | undefined;
  const hDec = scorecard?.hiringDecision as Record<string, unknown> | null | undefined;
  const questions = (scorecard?.questions as Array<Record<string, unknown>>) || [];
  const moduleBreakdown = (evalRes?.moduleBreakdown as Array<Record<string, unknown>>) || [];
  const ruleResults = (evalRes?.ruleResults as Array<Record<string, unknown>>) || [];

  const needsOverrideJustification =
    evalRes &&
    ((evalRes.eligibility_status === 'Not Cleared' && decisionForm.decision === 'Selected') ||
      (evalRes.eligibility_status === 'Cleared' && decisionForm.decision === 'Rejected') ||
      (evalRes.eligibility_status === 'Insufficient Assessment' &&
        (decisionForm.decision === 'Selected' || decisionForm.decision === 'Rejected')));

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 no-print">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">
            {mode === 'decisions'
              ? 'Hiring Decisions & Approvals'
              : mode === 'assessments'
              ? 'Panel Assessments & Locks'
              : mode === 'reports'
              ? 'Scorecard Reports & Exports'
              : 'Comprehensive Interview Scorecards'}
          </h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            Explainable deterministic scoring, rule-by-rule criteria trace, print-ready A4 scorecards, and audited hiring approvals
          </p>
        </div>

        {selectedId && (
          <div className="flex flex-wrap items-center gap-2">
            {user.permissions.includes('evaluation:run') && (
              <button
                onClick={() => runAutomatedEvaluation(selectedId)}
                className="px-3.5 py-2 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" /> Run Selection Engine
              </button>
            )}
            <button
              onClick={() => window.print()}
              className="px-3.5 py-2 border border-slate-300 dark:border-slate-700 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" /> Print A4 PDF
            </button>
            {user.permissions.includes('report:export') && (
              <>
                <button onClick={() => downloadAuthorizedFile(`/api/v1/reports/scorecards/${selectedId}/export/csv`, `scorecard-${selectedId}.csv`)} className="px-3 py-2 border border-slate-300 dark:border-slate-700 text-xs font-semibold rounded-lg inline-flex items-center gap-1 cursor-pointer">
                  <Download className="w-3.5 h-3.5" /> CSV
                </button>
                <button onClick={() => downloadAuthorizedFile(`/api/v1/reports/scorecards/${selectedId}/export/xlsx`, `scorecard-${selectedId}.xlsx`)} className="px-3 py-2 border border-slate-300 dark:border-slate-700 text-xs font-semibold rounded-lg inline-flex items-center gap-1 cursor-pointer">
                  <Download className="w-3.5 h-3.5" /> XLSX
                </button>
                <button onClick={() => downloadAuthorizedFile(`/api/v1/reports/scorecards/${selectedId}/export/json`, `scorecard-${selectedId}.json`)} className="px-3 py-2 border border-slate-300 dark:border-slate-700 text-xs font-semibold rounded-lg inline-flex items-center gap-1 cursor-pointer">
                  <Download className="w-3.5 h-3.5" /> JSON
                </button>
              </>
            )}
          </div>
        )}
      </div>

      {/* Interview Selector Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-wrap items-center gap-3 no-print">
        <span className="text-xs font-semibold text-slate-500">Select Interview:</span>
        <select
          value={selectedId}
          onChange={(e) => setSelectedId(e.target.value)}
          className="flex-1 min-w-[280px] px-3 py-2 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
        >
          {list.map((row) => (
            <option key={String(row.interview_id)} value={String(row.interview_id)}>
              {String(row.interview_code)} — {String(row.candidate_name)} ({String(row.job_title)}) ·{' '}
              {row.eligibility_status ? `${String(row.eligibility_status)} (${String(row.weighted_percentage)}%)` : String(row.status)}
            </option>
          ))}
        </select>
      </div>

      {/* Assessments Lock Control Strip */}
      {mode === 'assessments' && assessmentsData && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <h2 className="text-base font-bold">Panel Interviewer Scorecards</h2>
          {assessmentsData.blindHidden && (
            <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 text-xs text-amber-800 dark:text-amber-200">
              Blind Panel Evaluation is enabled: peer interviewer scores remain hidden until you submit your own scorecard.
            </div>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {assessmentsData.scorecards.map((sc) => (
              <div key={String(sc.id)} className="p-4 rounded-lg border border-slate-200 dark:border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-sm">{String(sc.interviewer_name)}</span>
                  <span className="font-mono text-sm font-bold text-blue-700 dark:text-blue-400 tabular-nums">
                    {String(sc.overall_percentage)}% ({String(sc.grade)})
                  </span>
                </div>
                <div className="text-xs text-slate-500">
                  Recommendation: <span className="font-semibold text-slate-800 dark:text-slate-200">{String(sc.recommendation)}</span> ·{' '}
                  {sc.is_locked ? 'Locked' : 'Draft / Open'}
                </div>
                <p className="text-xs text-slate-600 dark:text-slate-300">{String(sc.overall_remarks || '')}</p>
                {Boolean(sc.is_locked) && user.permissions.includes('assessment:reopen') && (
                  <button
                    onClick={() => reopenAssessment(selectedId, String(sc.interviewer_id))}
                    className="text-xs font-semibold text-amber-700 dark:text-amber-400 inline-flex items-center gap-1 hover:underline cursor-pointer"
                  >
                    <Unlock className="w-3.5 h-3.5" /> Reopen Evaluation
                  </button>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Hiring Decision Approval Panel */}
      {(mode === 'decisions' || user.permissions.includes('decision:write')) && iv && (
        <form onSubmit={submitDecision} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4 no-print">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-4">
            <div className="flex items-center gap-2">
              <Gavel className="w-4 h-4 text-blue-700 dark:text-blue-400" />
              <h2 className="text-base font-bold">Hiring Manager Final Decision</h2>
            </div>
            <div className="text-xs">
              Automated Recommendation:{' '}
              <span className="font-bold text-slate-900 dark:text-slate-100">
                {evalRes ? String(evalRes.eligibility_status) : 'Evaluation Pending'}
              </span>
              {hDec && (
                <span className="ml-3 font-bold text-blue-700 dark:text-blue-400">
                  · Current Decision: {String(hDec.decision)}
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="text-xs font-semibold text-slate-500">Final Hiring Status</label>
              <select
                value={decisionForm.decision}
                onChange={(e) => setDecisionForm({ ...decisionForm, decision: e.target.value })}
                className="w-full mt-1 px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
              >
                <option value="Selected">Selected</option>
                <option value="Rejected">Rejected</option>
                <option value="On Hold">On Hold</option>
                <option value="Additional Round Required">Additional Round Required</option>
                <option value="Decision Pending">Decision Pending</option>
                <option value="Withdrawn">Withdrawn</option>
              </select>
            </div>
            <div className="md:col-span-2">
              <label className="text-xs font-semibold text-slate-500">Decision Remarks (Audited)</label>
              <input
                required
                placeholder="Summarize job-relevant competencies and decision rationale..."
                value={decisionForm.remarks}
                onChange={(e) => setDecisionForm({ ...decisionForm, remarks: e.target.value })}
                className="w-full mt-1 px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950"
              />
            </div>
          </div>

          {needsOverrideJustification && (
            <div className="p-3.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-900 space-y-2">
              <div className="text-xs font-bold text-amber-900 dark:text-amber-200">
                Mandatory Override Justification Required
              </div>
              <input
                required
                minLength={8}
                placeholder="Explain why you are overriding the automated selection criteria result..."
                value={decisionForm.overrideReason}
                onChange={(e) => setDecisionForm({ ...decisionForm, overrideReason: e.target.value })}
                className="w-full px-3 py-2 text-sm border border-amber-300 dark:border-amber-800 rounded-lg bg-white dark:bg-slate-950"
              />
            </div>
          )}

          <div className="flex items-center justify-between pt-2">
            <label className="inline-flex items-center gap-2 text-xs cursor-pointer">
              <input
                type="checkbox"
                checked={decisionForm.notifyCandidate}
                onChange={(e) => setDecisionForm({ ...decisionForm, notifyCandidate: e.target.checked })}
              />
              <span>Send safe candidate status notification via Resend (never includes internal interviewer notes)</span>
            </label>
            <button
              type="submit"
              disabled={!user.permissions.includes('decision:write')}
              className="px-4 py-2 bg-blue-700 hover:bg-blue-800 disabled:opacity-50 text-white text-xs font-semibold rounded-lg cursor-pointer"
            >
              Approve &amp; Record Decision
            </button>
          </div>
        </form>
      )}

      {/* Print-Ready A4 Scorecard */}
      {iv && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 space-y-8 print-only-full">
          <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b border-slate-200 dark:border-slate-800 pb-6">
            <div>
              <div className="text-xs font-bold text-blue-700 dark:text-blue-400">{String(org?.name || 'Organization')} · Official Assessment Scorecard</div>
              <h2 className="text-2xl font-bold text-slate-900 dark:text-slate-100 mt-1">{String(iv.candidate_name)}</h2>
              <p className="text-xs text-slate-500 mt-1 font-mono">
                {String(iv.candidate_code)} · {String(iv.job_title)} ({String(iv.job_code)}) · {String(iv.round_name)} · {new Date(String(iv.scheduled_at_utc)).toLocaleDateString()}
              </p>
            </div>
            {evalRes && (
              <div className="text-right">
                <div className="text-xs text-slate-500">Weighted Score &amp; Eligibility</div>
                <div className="text-3xl font-bold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                  {String(evalRes.weighted_percentage)}% · Grade {String(evalRes.grade)}
                </div>
                <div className={`text-xs font-bold mt-1 ${evalRes.eligibility_status === 'Cleared' ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}>
                  {String(evalRes.eligibility_status)}
                  {hDec ? ` · Final: ${String(hDec.decision)}` : ''}
                </div>
              </div>
            )}
          </div>

          {/* Module Breakdown */}
          {moduleBreakdown.length > 0 && (
            <div className="space-y-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Module-Wise Weighted Performance</h3>
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                    <th className="py-2">Module</th>
                    <th className="py-2 text-right">Weightage</th>
                    <th className="py-2 text-right">Min Required</th>
                    <th className="py-2 text-right">Marks</th>
                    <th className="py-2 text-right">Score %</th>
                    <th className="py-2 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {moduleBreakdown.map((m) => (
                    <tr key={String(m.moduleName)}>
                      <td className="py-2.5 font-semibold">{String(m.moduleName)}</td>
                      <td className="py-2.5 text-right font-mono tabular-nums">{String(m.weightage)}%</td>
                      <td className="py-2.5 text-right font-mono tabular-nums">{String(m.minimumScore)}%</td>
                      <td className="py-2.5 text-right font-mono tabular-nums">{String(m.awarded)} / {String(m.max)}</td>
                      <td className="py-2.5 text-right font-mono font-bold tabular-nums">{String(m.percentage)}%</td>
                      <td className="py-2.5 text-right font-semibold">
                        <span className={m.passed ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}>
                          {m.passed ? 'Passed' : 'Failed'}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Selection Rules Trace */}
          {ruleResults.length > 0 && (
            <div className="space-y-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                Selection Criteria Rule Validation (v{String(evalRes?.criteria_version || 1)})
              </h3>
              <div className="divide-y divide-slate-200 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg">
                {ruleResults.map((r, i) => (
                  <div key={i} className="px-4 py-2.5 flex items-center justify-between text-xs gap-4">
                    <div className="flex items-center gap-2">
                      {r.passed ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      ) : (
                        <XCircle className="w-4 h-4 text-red-600 shrink-0" />
                      )}
                      <span className="font-medium text-slate-900 dark:text-slate-100">{String(r.label)}</span>
                    </div>
                    <div className="font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap">
                      Actual: <span className="font-bold">{String(r.actualValue)}</span> (Req: {String(r.requiredValue)})
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Question-Wise Table */}
          <div className="space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-slate-100">Question-Wise Evaluation Breakdown</h3>
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                  <th className="py-2">Question</th>
                  <th className="py-2">Module / Difficulty</th>
                  <th className="py-2">Outcome</th>
                  <th className="py-2 text-right">Score</th>
                  <th className="py-2 text-right">Grade</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {questions.map((q) => (
                  <tr key={String(q.publishedQuestionId)}>
                    <td className="py-2.5 pr-4">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">{String(q.title)}</div>
                      {Boolean(q.comments) && <div className="text-slate-500 mt-0.5">{String(q.comments)}</div>}
                    </td>
                    <td className="py-2.5 text-slate-600 dark:text-slate-300">{String(q.module)} · {String(q.difficulty)}</td>
                    <td className="py-2.5">{String(q.outcomeType)}</td>
                    <td className="py-2.5 text-right font-mono tabular-nums">{String(q.awardedMarks)} / {String(q.maxMarks)}</td>
                    <td className="py-2.5 text-right font-mono font-bold">{String(q.grade)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
