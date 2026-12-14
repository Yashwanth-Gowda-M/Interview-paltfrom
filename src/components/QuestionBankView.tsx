import { useEffect, useState } from 'react';
import * as XLSX from 'xlsx';
import { Plus, Upload, Download, Star, Search, Layers, ChevronLeft, ChevronRight, Pencil, Trash2 } from 'lucide-react';
import { apiFetch, downloadAuthorizedFile } from '../lib/api';
import type { AuthUser } from '../types/app';

interface ToastFn {
  (type: 'success' | 'error' | 'info', title: string, message?: string): void;
}

const QUESTION_TYPES = [
  'Definition',
  'Conceptual',
  'Scenario-based',
  'Troubleshooting',
  'Critical thinking',
  'Practical',
  'Coding',
  'Multiple choice',
  'Multiple select',
  'True or false',
  'Architecture design',
  'System design',
  'Behavioral',
  'Managerial',
  'Open-ended',
];

const DIFFICULTIES = ['Beginner', 'Intermediate', 'Advanced', 'Expert'];
const PRIORITIES = ['Low', 'Medium', 'High', 'Critical'];
const QUESTION_STATUSES = ['Draft', 'In Review', 'Approved', 'Active', 'Archived', 'Deprecated'];

const EMPTY_QUESTION_FORM = {
  title: '',
  description: '',
  domain: 'Information Technology',
  jobRole: '',
  module: '',
  topic: '',
  subtopic: 'General',
  technology: 'General',
  difficulty: 'Intermediate',
  experienceLevel: 'Mid-Senior',
  questionType: 'Conceptual',
  expectedAnswer: '',
  evaluationRubric: '',
  maxMarks: 10,
  expectedDurationSeconds: 300,
  priority: 'Medium',
  tags: '',
  isMandatory: false,
  isCritical: false,
  codeSnippet: '',
  codeLanguage: 'plaintext',
  status: 'Active',
};

export function QuestionBankView({ user, toast, mode = 'questions' }: { user: AuthUser; toast: ToastFn; mode?: 'questions' | 'collections' }) {
  const [questions, setQuestions] = useState<Array<Record<string, unknown>>>([]);
  const [collections, setCollections] = useState<Array<Record<string, unknown>>>([]);
  const [facets, setFacets] = useState<{
    domains: string[];
    jobRoles: string[];
    modules: string[];
    topics: string[];
    subtopics: string[];
  }>({ domains: [], jobRoles: [], modules: [], topics: [], subtopics: [] });

  const [filters, setFilters] = useState({
    search: '',
    domain: '',
    jobRole: '',
    module: '',
    topic: '',
    subtopic: '',
    difficulty: '',
    questionType: '',
    priority: '',
    usage: '',
    favorites: false,
    mandatory: false,
  });
  const [page, setPage] = useState(1);
  const [meta, setMeta] = useState<{ total: number; totalPages: number }>({ total: 0, totalPages: 1 });
  const [selectedQ, setSelectedQ] = useState<Record<string, unknown> | null>(null);

  const [showQuestionModal, setShowQuestionModal] = useState(false);
  const [editingQuestionId, setEditingQuestionId] = useState<string | null>(null);
  const [confirmDeleteQId, setConfirmDeleteQId] = useState<string | null>(null);
  const [form, setForm] = useState({ ...EMPTY_QUESTION_FORM });

  const [showImport, setShowImport] = useState(false);
  const [importRows, setImportRows] = useState<Array<Record<string, unknown>>>([]);
  const [importSummary, setImportSummary] = useState<{ total: number; inserted: number; duplicates: number; failed: number } | null>(null);

  const [showColModal, setShowColModal] = useState(false);
  const [editingColId, setEditingColId] = useState<string | null>(null);
  const [confirmDeleteColId, setConfirmDeleteColId] = useState<string | null>(null);
  const [colForm, setColForm] = useState({ name: '', description: '', jobRole: '', questionIds: [] as string[] });

  const canWrite = user.isSuperAdmin || user.permissions.includes('question:write');

  const loadFacets = () => {
    const qs = new URLSearchParams();
    if (filters.domain) qs.set('domain', filters.domain);
    if (filters.jobRole) qs.set('jobRole', filters.jobRole);
    if (filters.module) qs.set('module', filters.module);
    if (filters.topic) qs.set('topic', filters.topic);
    apiFetch<typeof facets>(`/api/v1/questions/facets?${qs.toString()}`)
      .then((r) => setFacets(r.data))
      .catch(() => {});
  };

  const loadQuestions = (targetPage = page) => {
    const qs = new URLSearchParams({ page: String(targetPage), pageSize: '15' });
    if (filters.search) qs.set('search', filters.search);
    if (filters.domain) qs.set('domain', filters.domain);
    if (filters.jobRole) qs.set('jobRole', filters.jobRole);
    if (filters.module) qs.set('module', filters.module);
    if (filters.topic) qs.set('topic', filters.topic);
    if (filters.subtopic) qs.set('subtopic', filters.subtopic);
    if (filters.difficulty) qs.set('difficulty', filters.difficulty);
    if (filters.questionType) qs.set('questionType', filters.questionType);
    if (filters.priority) qs.set('priority', filters.priority);
    if (filters.usage) qs.set('usage', filters.usage);
    if (filters.favorites) qs.set('favorites', 'true');
    if (filters.mandatory) qs.set('mandatory', 'true');

    apiFetch<{ questions: Array<Record<string, unknown>> }>(`/api/v1/questions?${qs.toString()}`)
      .then((r) => {
        setQuestions(r.data.questions);
        setMeta({ total: r.meta?.total || 0, totalPages: r.meta?.totalPages || 1 });
      })
      .catch((err) => toast('error', 'Failed to load questions', err.message));
  };

  const loadCollections = () => {
    apiFetch<{ collections: Array<Record<string, unknown>> }>('/api/v1/question-collections')
      .then((r) => setCollections(r.data.collections))
      .catch(() => {});
  };

  useEffect(() => {
    loadFacets();
  }, [filters.domain, filters.jobRole, filters.module, filters.topic, user.organizationId]);

  useEffect(() => {
    loadQuestions(page);
    loadCollections();
  }, [page, user.organizationId]);

  function openCreateQuestion() {
    setEditingQuestionId(null);
    setForm({ ...EMPTY_QUESTION_FORM });
    setShowQuestionModal(true);
  }

  function openEditQuestion(q: Record<string, unknown>) {
    const tagsArr = JSON.parse(String(q.tags_json || '[]')) as string[];
    setEditingQuestionId(String(q.id));
    setForm({
      title: String(q.title || ''),
      description: String(q.description || ''),
      domain: String(q.domain || 'Information Technology'),
      jobRole: String(q.job_role || ''),
      module: String(q.module || ''),
      topic: String(q.topic || ''),
      subtopic: String(q.subtopic || 'General'),
      technology: String(q.technology || 'General'),
      difficulty: String(q.difficulty || 'Intermediate'),
      experienceLevel: String(q.experience_level || 'Mid-Senior'),
      questionType: String(q.question_type || 'Conceptual'),
      expectedAnswer: String(q.expected_answer || ''),
      evaluationRubric: String(q.evaluation_rubric || ''),
      maxMarks: Number(q.max_marks || 10),
      expectedDurationSeconds: Number(q.expected_duration_seconds || 300),
      priority: String(q.priority || 'Medium'),
      tags: tagsArr.join(', '),
      isMandatory: Boolean(q.is_mandatory),
      isCritical: Boolean(q.is_critical),
      codeSnippet: String(q.code_snippet || ''),
      codeLanguage: String(q.code_language || 'plaintext'),
      status: String(q.status || 'Active'),
    });
    setSelectedQ(null);
    setShowQuestionModal(true);
  }

  async function handleSaveQuestion(e: React.FormEvent) {
    e.preventDefault();
    const payload = {
      ...form,
      maxMarks: Number(form.maxMarks),
      expectedDurationSeconds: Number(form.expectedDurationSeconds),
      tags: form.tags.split(',').map((t) => t.trim()).filter(Boolean),
    };
    try {
      if (editingQuestionId) {
        await apiFetch(`/api/v1/questions/${editingQuestionId}`, { method: 'PATCH', body: JSON.stringify(payload) });
        toast('success', 'Question updated (new version recorded)', form.title);
      } else {
        await apiFetch('/api/v1/questions', { method: 'POST', body: JSON.stringify(payload) });
        toast('success', 'Question added to centralized bank', form.title);
      }
      setShowQuestionModal(false);
      loadFacets();
      loadQuestions(editingQuestionId ? page : 1);
    } catch (err) {
      toast('error', editingQuestionId ? 'Failed to update question' : 'Failed to create question', err instanceof Error ? err.message : undefined);
    }
  }

  async function handleDeleteQuestion(id: string) {
    try {
      await apiFetch(`/api/v1/questions/${id}`, { method: 'DELETE' });
      toast('success', 'Question deleted');
      setSelectedQ(null);
      setConfirmDeleteQId(null);
      loadFacets();
      loadQuestions(page);
    } catch (err) {
      toast('error', 'Failed to delete question', err instanceof Error ? err.message : undefined);
    }
  }

  async function handleToggleFavorite(id: string) {
    try {
      await apiFetch(`/api/v1/questions/${id}/favorite`, { method: 'POST' });
      loadQuestions(page);
    } catch (err) {
      toast('error', 'Favorite update failed', err instanceof Error ? err.message : undefined);
    }
  }

  function handleDownloadTemplate() {
    const csv = [
      'title,description,domain,jobRole,module,topic,subtopic,difficulty,questionType,expectedAnswer,evaluationRubric,maxMarks,expectedDurationSeconds,priority,tags',
      '"Explain Pod Eviction Under Memory Pressure","Describe kubelet eviction thresholds and QoS classes (Guaranteed, Burstable, BestEffort).","Information Technology","DevOps Engineer","Kubernetes","Scheduling","Eviction","Intermediate","Conceptual","BestEffort pods are evicted first when memory.available drops below hard eviction threshold.","5 pts QoS hierarchy. 5 pts kubelet thresholds.",10,300,"High","kubernetes;qos"',
    ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'talentgrid-question-import-template.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  async function handleImportFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportSummary(null);
    if (file.name.endsWith('.json')) {
      const text = await file.text();
      const parsed = JSON.parse(text) as Array<Record<string, unknown>>;
      setImportRows(Array.isArray(parsed) ? parsed : []);
    } else {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf, { type: 'array' });
      const sheet = wb.Sheets[wb.SheetNames[0]];
      const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet);
      const normalized = rawRows.map((r) => ({
        title: String(r.title || ''),
        description: String(r.description || ''),
        domain: String(r.domain || 'Information Technology'),
        jobRole: String(r.jobRole || 'General'),
        module: String(r.module || 'General'),
        topic: String(r.topic || 'General'),
        subtopic: String(r.subtopic || 'General'),
        difficulty: String(r.difficulty || 'Intermediate'),
        questionType: String(r.questionType || 'Conceptual'),
        expectedAnswer: String(r.expectedAnswer || 'See rubric'),
        evaluationRubric: String(r.evaluationRubric || 'Evaluate accuracy'),
        maxMarks: Number(r.maxMarks || 10),
        expectedDurationSeconds: Number(r.expectedDurationSeconds || 300),
        priority: String(r.priority || 'Medium'),
        tags: String(r.tags || '').split(/[;,]/).map((t) => t.trim()).filter(Boolean),
      }));
      setImportRows(normalized);
    }
  }

  async function executeBatchImport() {
    if (importRows.length === 0) return;
    let totalIns = 0;
    let totalDup = 0;
    let totalFail = 0;
    try {
      for (let i = 0; i < importRows.length; i += 500) {
        const chunk = importRows.slice(i, i + 500);
        const res = await apiFetch<{ total: number; inserted: number; duplicates: number; failed: number }>('/api/v1/questions/bulk-import', {
          method: 'POST',
          body: JSON.stringify({ rows: chunk, skipDuplicates: true }),
        });
        totalIns += res.data.inserted;
        totalDup += res.data.duplicates;
        totalFail += res.data.failed;
      }
      setImportSummary({ total: importRows.length, inserted: totalIns, duplicates: totalDup, failed: totalFail });
      toast('success', 'Bulk import completed', `${totalIns} inserted, ${totalDup} duplicates skipped`);
      loadFacets();
      loadQuestions(1);
    } catch (err) {
      toast('error', 'Bulk import failed', err instanceof Error ? err.message : undefined);
    }
  }

  function openCreateCollection() {
    setEditingColId(null);
    setColForm({ name: '', description: '', jobRole: '', questionIds: [] });
    setShowColModal(true);
  }

  function openEditCollection(c: Record<string, unknown>) {
    setEditingColId(String(c.id));
    setColForm({
      name: String(c.name || ''),
      description: String(c.description || ''),
      jobRole: String(c.job_role || ''),
      questionIds: String(c.question_ids_csv || '').split(',').filter(Boolean),
    });
    setShowColModal(true);
  }

  async function handleSaveCollection(e: React.FormEvent) {
    e.preventDefault();
    try {
      if (editingColId) {
        await apiFetch(`/api/v1/question-collections/${editingColId}`, {
          method: 'PATCH',
          body: JSON.stringify(colForm),
        });
        toast('success', 'Question collection updated', colForm.name);
      } else {
        await apiFetch('/api/v1/question-collections', {
          method: 'POST',
          body: JSON.stringify(colForm),
        });
        toast('success', 'Question collection created', colForm.name);
      }
      setShowColModal(false);
      loadCollections();
    } catch (err) {
      toast('error', 'Failed to save collection', err instanceof Error ? err.message : undefined);
    }
  }

  async function handleDeleteCollection(id: string) {
    try {
      await apiFetch(`/api/v1/question-collections/${id}`, { method: 'DELETE' });
      toast('success', 'Question collection deleted');
      setConfirmDeleteColId(null);
      loadCollections();
    } catch (err) {
      toast('error', 'Delete collection failed', err instanceof Error ? err.message : undefined);
    }
  }

  if (mode === 'collections') {
    return (
      <div className="space-y-6">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Question Collections</h1>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
              Reusable, curated interview question sets bound to job roles and interview schedules
            </p>
          </div>
          {canWrite && (
            <button onClick={openCreateCollection} className="px-4 py-2 bg-blue-700 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer">
              <Layers className="w-3.5 h-3.5" /> New Collection
            </button>
          )}
        </div>

        {collections.length === 0 ? (
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center space-y-3">
            <p className="text-sm text-slate-600 dark:text-slate-300">No question collections created yet.</p>
            {canWrite && (
              <button onClick={openCreateCollection} className="px-4 py-2 bg-blue-700 text-white text-xs font-semibold rounded-lg cursor-pointer">
                Create First Collection
              </button>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {collections.map((c) => {
              const cid = String(c.id);
              const confirming = confirmDeleteColId === cid;
              return (
                <div key={cid} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3">
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="text-xs font-mono text-slate-500">{String(c.job_role || 'Multi-Role')} · {String(c.question_count)} questions</div>
                      <h3 className="text-base font-bold text-slate-900 dark:text-slate-100 mt-1">{String(c.name)}</h3>
                    </div>
                    {canWrite && (
                      <div className="flex items-center gap-2.5 text-xs shrink-0">
                        <button onClick={() => openEditCollection(c)} className="font-semibold text-blue-700 dark:text-blue-400 hover:underline inline-flex items-center gap-1 cursor-pointer">
                          <Pencil className="w-3 h-3" /> Edit
                        </button>
                        {confirming ? (
                          <span className="inline-flex items-center gap-1.5">
                            <button onClick={() => handleDeleteCollection(cid)} className="font-semibold text-red-700 dark:text-red-400 hover:underline cursor-pointer">Confirm</button>
                            <button onClick={() => setConfirmDeleteColId(null)} className="text-slate-500 hover:underline cursor-pointer">Cancel</button>
                          </span>
                        ) : (
                          <button onClick={() => setConfirmDeleteColId(cid)} className="font-semibold text-red-700 dark:text-red-400 hover:underline inline-flex items-center gap-1 cursor-pointer">
                            <Trash2 className="w-3 h-3" /> Delete
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300">{String(c.description || '')}</p>
                </div>
              );
            })}
          </div>
        )}

        {showColModal && (
          <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
            <form onSubmit={handleSaveCollection} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 w-full max-w-lg space-y-4 max-h-[85vh] overflow-y-auto">
              <h3 className="text-lg font-bold">{editingColId ? 'Edit Question Collection' : 'Create Question Collection'}</h3>
              <input required placeholder="Collection Name" value={colForm.name} onChange={(e) => setColForm({ ...colForm, name: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              <input placeholder="Target Job Role" value={colForm.jobRole} onChange={(e) => setColForm({ ...colForm, jobRole: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              <textarea placeholder="Description" value={colForm.description} onChange={(e) => setColForm({ ...colForm, description: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              <div className="border border-slate-200 dark:border-slate-800 rounded-lg p-3 max-h-48 overflow-y-auto space-y-1.5">
                {questions.length === 0 ? (
                  <div className="text-xs text-slate-500">Add questions to your Question Bank first to include them here.</div>
                ) : (
                  questions.map((q) => {
                    const id = String(q.id);
                    const checked = colForm.questionIds.includes(id);
                    return (
                      <label key={id} className="flex items-center gap-2 text-xs cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setColForm({
                              ...colForm,
                              questionIds: checked ? colForm.questionIds.filter((x) => x !== id) : [...colForm.questionIds, id],
                            })
                          }
                        />
                        <span className="font-mono text-slate-500">{String(q.module)}</span>
                        <span className="truncate">{String(q.title)}</span>
                      </label>
                    );
                  })
                )}
              </div>
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setShowColModal(false)} className="px-4 py-2 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer">Cancel</button>
                <button type="submit" className="px-4 py-2 text-xs font-semibold bg-blue-700 text-white rounded-lg cursor-pointer">Save Collection</button>
              </div>
            </form>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 dark:text-slate-100">Centralized Question Bank</h1>
          <p className="text-sm text-slate-500 dark:text-slate-400 mt-1">
            {meta.total} indexed questions · Domain → Job Role → Module → Topic → Subtopic hierarchy
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            onClick={() => downloadAuthorizedFile('/api/v1/questions/export/xlsx', 'talentgrid-question-bank.xlsx').catch((e) => toast('error', 'Export failed', e.message))}
            className="px-3.5 py-2 border border-slate-300 dark:border-slate-700 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Export XLSX
          </button>
          {(user.isSuperAdmin || user.permissions.includes('question:import')) && (
            <button
              onClick={() => setShowImport(true)}
              className="px-3.5 py-2 border border-slate-300 dark:border-slate-700 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" /> Bulk Import (CSV/XLSX/JSON)
            </button>
          )}
          {canWrite && (
            <button
              onClick={openCreateQuestion}
              className="px-4 py-2 bg-blue-700 hover:bg-blue-800 text-white text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" /> New Question
            </button>
          )}
        </div>
      </div>

      {/* Multi-level Cascading Filters */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 space-y-3">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <div className="relative lg:col-span-2">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              value={filters.search}
              onChange={(e) => setFilters({ ...filters, search: e.target.value })}
              onKeyDown={(e) => e.key === 'Enter' && loadQuestions(1)}
              placeholder="Search title, description, tags, code..."
              className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg"
            />
          </div>
          <select value={filters.domain} onChange={(e) => setFilters({ ...filters, domain: e.target.value, jobRole: '', module: '', topic: '', subtopic: '' })} className="px-2.5 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
            <option value="">All Domains</option>
            {facets.domains.map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
          <select value={filters.jobRole} onChange={(e) => setFilters({ ...filters, jobRole: e.target.value, module: '', topic: '', subtopic: '' })} className="px-2.5 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
            <option value="">All Job Roles</option>
            {facets.jobRoles.map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
          <select value={filters.module} onChange={(e) => setFilters({ ...filters, module: e.target.value, topic: '', subtopic: '' })} className="px-2.5 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
            <option value="">All Modules</option>
            {facets.modules.map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 items-center">
          <select value={filters.topic} onChange={(e) => setFilters({ ...filters, topic: e.target.value, subtopic: '' })} className="px-2.5 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
            <option value="">All Topics</option>
            {facets.topics.map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
          <select value={filters.difficulty} onChange={(e) => setFilters({ ...filters, difficulty: e.target.value })} className="px-2.5 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
            <option value="">All Difficulties</option>
            {DIFFICULTIES.map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
          <select value={filters.questionType} onChange={(e) => setFilters({ ...filters, questionType: e.target.value })} className="px-2.5 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
            <option value="">All Question Types</option>
            {QUESTION_TYPES.map((v) => <option key={v} value={v}>{v}</option>)}
          </select>
          <select value={filters.usage} onChange={(e) => setFilters({ ...filters, usage: e.target.value })} className="px-2.5 py-2 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg">
            <option value="">Any Usage</option>
            <option value="used">Previously Asked</option>
            <option value="unused">Unused Only</option>
          </select>
          <div className="flex items-center gap-3 text-xs">
            <label className="inline-flex items-center gap-1 cursor-pointer">
              <input type="checkbox" checked={filters.mandatory} onChange={(e) => setFilters({ ...filters, mandatory: e.target.checked })} />
              <span>Mandatory</span>
            </label>
            <label className="inline-flex items-center gap-1 cursor-pointer">
              <input type="checkbox" checked={filters.favorites} onChange={(e) => setFilters({ ...filters, favorites: e.target.checked })} />
              <span>Favorites</span>
            </label>
          </div>
          <div className="flex justify-end gap-2">
            <button
              onClick={() => {
                setFilters({ search: '', domain: '', jobRole: '', module: '', topic: '', subtopic: '', difficulty: '', questionType: '', priority: '', usage: '', favorites: false, mandatory: false });
                setPage(1);
                setTimeout(() => loadQuestions(1), 0);
              }}
              className="px-3 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer"
            >
              Reset
            </button>
            <button onClick={() => { setPage(1); loadQuestions(1); }} className="px-4 py-2 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 text-xs font-semibold rounded-lg cursor-pointer">
              Filter
            </button>
          </div>
        </div>
      </div>

      {/* Questions Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-xs font-semibold text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                <th className="py-3 px-4">Code</th>
                <th className="py-3 px-4">Question &amp; Hierarchy</th>
                <th className="py-3 px-4">Type &amp; Difficulty</th>
                <th className="py-3 px-4 text-right">Marks / Time</th>
                <th className="py-3 px-4 text-right">Asked</th>
                <th className="py-3 px-4 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-sm">
              {questions.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-10 text-center text-xs text-slate-500 dark:text-slate-400">
                    No questions in bank yet. Create your first question or bulk-import via CSV/XLSX/JSON.
                  </td>
                </tr>
              ) : (
                questions.map((q) => {
                  const qid = String(q.id);
                  const confirming = confirmDeleteQId === qid;
                  return (
                    <tr key={qid} className="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                      <td className="py-3.5 px-4 font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">{String(q.question_code)}</td>
                      <td className="py-3.5 px-4">
                        <button onClick={() => setSelectedQ(q)} className="text-left font-semibold text-slate-900 dark:text-slate-100 hover:text-blue-700 dark:hover:text-blue-400 cursor-pointer">
                          {String(q.title)}
                        </button>
                        <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                          {String(q.domain)} · {String(q.job_role)} · {String(q.module)} · {String(q.topic)}
                          {q.is_critical ? ' · Critical' : ''}
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-xs text-slate-700 dark:text-slate-300">
                        <div>{String(q.question_type)}</div>
                        <div className="text-slate-500">{String(q.difficulty)} · {String(q.priority)}</div>
                      </td>
                      <td className="py-3.5 px-4 text-right text-xs font-mono tabular-nums text-slate-700 dark:text-slate-300">
                        {String(q.max_marks)} pts · {Math.round(Number(q.expected_duration_seconds) / 60)}m
                      </td>
                      <td className="py-3.5 px-4 text-right text-xs font-mono tabular-nums text-slate-500">
                        {String(q.interview_frequency)}x
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap space-x-2">
                        <button onClick={() => handleToggleFavorite(qid)} className="p-1 text-slate-400 hover:text-amber-500 cursor-pointer align-middle" title="Toggle Favorite">
                          <Star className={`w-4 h-4 ${q.is_favorite ? 'fill-amber-500 text-amber-500' : ''}`} />
                        </button>
                        {canWrite && (
                          <>
                            <button onClick={() => openEditQuestion(q)} className="text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline inline-flex items-center gap-1 cursor-pointer">
                              <Pencil className="w-3 h-3" /> Edit
                            </button>
                            {confirming ? (
                              <span className="inline-flex items-center gap-1.5 text-xs">
                                <button onClick={() => handleDeleteQuestion(qid)} className="font-semibold text-red-700 dark:text-red-400 hover:underline cursor-pointer">Confirm</button>
                                <button onClick={() => setConfirmDeleteQId(null)} className="text-slate-500 hover:underline cursor-pointer">Cancel</button>
                              </span>
                            ) : (
                              <button onClick={() => setConfirmDeleteQId(qid)} className="text-xs font-semibold text-red-700 dark:text-red-400 hover:underline inline-flex items-center gap-1 cursor-pointer">
                                <Trash2 className="w-3 h-3" /> Delete
                              </button>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Server-Side Pagination */}
        <div className="px-6 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500">
          <span className="tabular-nums">Page {page} of {meta.totalPages} ({meta.total} total)</span>
          <div className="flex items-center gap-2">
            <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="p-1.5 border border-slate-300 dark:border-slate-700 rounded disabled:opacity-40 cursor-pointer">
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button disabled={page >= meta.totalPages} onClick={() => setPage((p) => p + 1)} className="p-1.5 border border-slate-300 dark:border-slate-700 rounded disabled:opacity-40 cursor-pointer">
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Inspect Question Drawer */}
      {selectedQ && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 w-full max-w-2xl max-h-[85vh] overflow-y-auto space-y-4">
            <div className="flex items-start justify-between">
              <div>
                <div className="text-xs font-mono text-slate-500">{String(selectedQ.question_code)} · v{String(selectedQ.version)} · {String(selectedQ.status)}</div>
                <h3 className="text-xl font-bold text-slate-900 dark:text-slate-100 mt-1">{String(selectedQ.title)}</h3>
              </div>
              <button onClick={() => setSelectedQ(null)} className="text-xs font-semibold text-slate-500 hover:text-slate-900 cursor-pointer">Close</button>
            </div>
            <p className="text-sm text-slate-700 dark:text-slate-300 whitespace-pre-wrap">{String(selectedQ.description)}</p>
            {Boolean(selectedQ.code_snippet) && (
              <pre className="p-3 rounded-lg bg-slate-950 text-slate-100 font-mono text-xs overflow-x-auto">{String(selectedQ.code_snippet)}</pre>
            )}
            <div className="p-4 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-2 text-xs">
              <div className="font-bold text-slate-900 dark:text-slate-100">Expected Answer</div>
              <p className="text-slate-700 dark:text-slate-300">{String(selectedQ.expected_answer)}</p>
              <div className="font-bold text-slate-900 dark:text-slate-100 pt-2">Evaluation Rubric ({String(selectedQ.max_marks)} Marks)</div>
              <p className="text-slate-700 dark:text-slate-300">{String(selectedQ.evaluation_rubric)}</p>
            </div>
            {canWrite && (
              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                <button onClick={() => openEditQuestion(selectedQ)} className="px-3.5 py-2 text-xs font-semibold text-blue-700 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/30 rounded-lg inline-flex items-center gap-1.5 cursor-pointer">
                  <Pencil className="w-3.5 h-3.5" /> Edit Question
                </button>
                <button onClick={() => handleDeleteQuestion(String(selectedQ.id))} className="px-3.5 py-2 text-xs font-semibold text-red-700 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30 rounded-lg inline-flex items-center gap-1.5 cursor-pointer">
                  <Trash2 className="w-3.5 h-3.5" /> Delete Question
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Create / Edit Question Modal */}
      {showQuestionModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form onSubmit={handleSaveQuestion} className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 w-full max-w-2xl max-h-[90vh] overflow-y-auto space-y-3.5">
            <h3 className="text-lg font-bold">{editingQuestionId ? 'Edit Question (Creates New Version)' : 'Create Question'}</h3>
            <input required placeholder="Question Title" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            <textarea required rows={3} placeholder="Full prompt / scenario description" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <input required placeholder="Domain" value={form.domain} onChange={(e) => setForm({ ...form, domain: e.target.value })} className="px-2.5 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              <input required placeholder="Job Role" value={form.jobRole} onChange={(e) => setForm({ ...form, jobRole: e.target.value })} className="px-2.5 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              <input required placeholder="Module" value={form.module} onChange={(e) => setForm({ ...form, module: e.target.value })} className="px-2.5 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              <input required placeholder="Topic" value={form.topic} onChange={(e) => setForm({ ...form, topic: e.target.value })} className="px-2.5 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <select value={form.difficulty} onChange={(e) => setForm({ ...form, difficulty: e.target.value })} className="px-2.5 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950">
                {DIFFICULTIES.map((d) => <option key={d} value={d}>{d}</option>)}
              </select>
              <select value={form.questionType} onChange={(e) => setForm({ ...form, questionType: e.target.value })} className="px-2.5 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950">
                {QUESTION_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              <select value={form.priority} onChange={(e) => setForm({ ...form, priority: e.target.value })} className="px-2.5 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950">
                {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
              <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })} className="px-2.5 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950">
                {QUESTION_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <input placeholder="Subtopic" value={form.subtopic} onChange={(e) => setForm({ ...form, subtopic: e.target.value })} className="px-2.5 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              <input type="number" min={1} max={1000} placeholder="Max Marks" value={form.maxMarks} onChange={(e) => setForm({ ...form, maxMarks: Number(e.target.value) })} className="px-2.5 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              <input type="number" min={30} max={7200} placeholder="Duration (sec)" value={form.expectedDurationSeconds} onChange={(e) => setForm({ ...form, expectedDurationSeconds: Number(e.target.value) })} className="px-2.5 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
              <input placeholder="Tags (comma separated)" value={form.tags} onChange={(e) => setForm({ ...form, tags: e.target.value })} className="px-2.5 py-2 text-xs border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            </div>
            <textarea required rows={2} placeholder="Expected Answer" value={form.expectedAnswer} onChange={(e) => setForm({ ...form, expectedAnswer: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            <textarea required rows={2} placeholder="Evaluation Rubric" value={form.evaluationRubric} onChange={(e) => setForm({ ...form, evaluationRubric: e.target.value })} className="w-full px-3 py-2 text-sm border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            <textarea rows={2} placeholder="Optional Code / Configuration Snippet" value={form.codeSnippet} onChange={(e) => setForm({ ...form, codeSnippet: e.target.value })} className="w-full px-3 py-2 text-xs font-mono border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-950" />
            <div className="flex items-center gap-4 text-xs">
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={form.isMandatory} onChange={(e) => setForm({ ...form, isMandatory: e.target.checked })} />
                <span>Mandatory Question</span>
              </label>
              <label className="inline-flex items-center gap-1.5 cursor-pointer">
                <input type="checkbox" checked={form.isCritical} onChange={(e) => setForm({ ...form, isCritical: e.target.checked })} />
                <span>Critical Question</span>
              </label>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowQuestionModal(false)} className="px-4 py-2 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer">Cancel</button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold bg-blue-700 text-white rounded-lg cursor-pointer">
                {editingQuestionId ? 'Save Changes' : 'Save Question'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Bulk Import Modal */}
      {showImport && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 w-full max-w-xl space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold">Bulk Question Import (CSV, XLSX, JSON)</h3>
              <button onClick={handleDownloadTemplate} className="text-xs font-semibold text-blue-700 dark:text-blue-400 hover:underline cursor-pointer">
                Download CSV Template
              </button>
            </div>
            <input type="file" accept=".csv,.xlsx,.xls,.json" onChange={handleImportFile} className="w-full text-xs border border-slate-300 dark:border-slate-700 rounded-lg p-3" />
            {importRows.length > 0 && (
              <div className="text-xs text-slate-600 dark:text-slate-300 p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                Ready to batch-import <span className="font-bold tabular-nums">{importRows.length}</span> records (chunks of 500 with duplicate hash checking).
              </div>
            )}
            {importSummary && (
              <div className="text-xs p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-emerald-800 dark:text-emerald-200 tabular-nums">
                Imported {importSummary.inserted} / {importSummary.total} questions · {importSummary.duplicates} duplicates skipped · {importSummary.failed} failed.
              </div>
            )}
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowImport(false)} className="px-4 py-2 text-xs font-semibold border border-slate-300 dark:border-slate-700 rounded-lg cursor-pointer">Close</button>
              <button disabled={importRows.length === 0} onClick={executeBatchImport} className="px-4 py-2 text-xs font-semibold bg-blue-700 disabled:opacity-50 text-white rounded-lg cursor-pointer">
                Start Batch Import
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
