import React, { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  Play,
  Plus,
  Search,
  Shuffle,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type { CaseBundle, DecisionAction, EngineMeta, ObservationInput } from '../types/trustchain';
import { TraceCompareModal } from './TraceCompareModal';
import { TraceInspector } from './TraceInspector';

interface DecisionWorkbenchProps {
  meta: EngineMeta;
  activeBundle: CaseBundle | null;
  loadingCase?: boolean;
  caseLoadError?: string | null;
  onRetryCase?: () => void;
  onCaseUpdate: (bundle: CaseBundle) => void;
  onSelectCaseId: (caseId: string) => void;
}

const DEFAULT_SOURCES = [
  'credit_bureau',
  'bank_statements',
  'kyc_provider',
  'applicant_self_report',
  'third_party_scorer',
];

const SOURCE_TIER_HINTS: Record<string, string> = {
  credit_bureau: 'Verified',
  bank_statements: 'Verified',
  kyc_provider: 'Verified',
  third_party_scorer: 'Estimate',
  applicant_self_report: 'Self-report',
};

const PAGE_SIZE = 10;

function nextCaseId(existing: string[], prefix: string): string {
  let n = existing.length + 1;
  while (existing.includes(`${prefix}-${String(n).padStart(3, '0')}`)) {
    n += 1;
  }
  return `${prefix}-${String(n).padStart(3, '0')}`;
}

export const DecisionWorkbench: React.FC<DecisionWorkbenchProps> = ({
  meta,
  activeBundle,
  loadingCase = false,
  caseLoadError = null,
  onRetryCase,
  onCaseUpdate,
  onSelectCaseId,
}) => {
  const existingIds = meta.cases.map((c) => c.case_id);
  const [caseId, setCaseId] = useState<string>(() =>
    existingIds.includes('DEMO-001') ? nextCaseId(existingIds, 'CASE') : 'DEMO-001'
  );
  const [product, setProduct] = useState('SMB term loan');
  const [channel, setChannel] = useState('online');
  const [observations, setObservations] = useState<ObservationInput[]>(() =>
    meta.hand_case.map((o) => ({ ...o }))
  );
  const [worldTruth, setWorldTruth] = useState<boolean | null>(null);
  const [revealTruth, setRevealTruth] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showBuilder, setShowBuilder] = useState<boolean>(!activeBundle);

  // Search, Filter, Pagination & Compare State
  const [caseSearch, setCaseSearch] = useState<string>('');
  const [actionFilter, setActionFilter] = useState<'ALL' | DecisionAction | 'CONFLICT'>('ALL');
  const [page, setPage] = useState(1);
  const [compareOpen, setCompareOpen] = useState(false);

  const featureNames = Object.keys(meta.specs);

  const filteredCases = useMemo(() => {
    const tokens = caseSearch.trim().toLowerCase().split(/\s+/).filter(Boolean);
    return meta.cases.filter((c) => {
      if (actionFilter === 'CONFLICT' && c.conflicts_count === 0) return false;
      if (actionFilter !== 'ALL' && actionFilter !== 'CONFLICT' && c.action !== actionFilter) return false;
      if (tokens.length === 0) return true;
      const summaryText = [
        c.case_id,
        c.trace_id,
        c.action,
        c.model_action,
        c.decided_by,
        `p=${c.p_good.toFixed(2)}`,
        `v${c.model_version}`,
        c.has_outcome ? c.outcome?.actual_outcome ?? '' : 'pending',
        c.outcome?.classification ?? '',
        c.outcome?.notes ?? '',
      ]
        .join(' ')
        .toLowerCase();
      return tokens.every((tok) => summaryText.includes(tok));
    });
  }, [meta.cases, caseSearch, actionFilter]);

  const totalPages = Math.max(1, Math.ceil(filteredCases.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pagedCases = useMemo(
    () => filteredCases.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredCases, safePage]
  );

  const activeCaseId = activeBundle?.trace.case_id || '';
  const activeInFiltered = filteredCases.some((c) => c.case_id === activeCaseId);

  const loadPreset = (preset: 'demo' | 'clean' | 'sanctions' | 'missing_kyc' | 'amount_limit') => {
    setWorldTruth(null);
    setRevealTruth(false);
    setError(null);
    setShowBuilder(true);

    if (preset === 'demo') {
      setCaseId(existingIds.includes('DEMO-001') ? nextCaseId(existingIds, 'DEMO') : 'DEMO-001');
      setProduct('SMB term loan');
      setChannel('online');
      setObservations(meta.hand_case.map((o) => ({ ...o })));
      return;
    }

    const base: ObservationInput[] = [
      { obs_id: 'O1', feature: 'credit_score', value: 700, source: 'credit_bureau', age_days: 5 },
      { obs_id: 'O2', feature: 'income_monthly', value: 5000, source: 'bank_statements', age_days: 5 },
      { obs_id: 'O3', feature: 'debt_ratio', value: 0.25, source: 'credit_bureau', age_days: 5 },
      { obs_id: 'O4', feature: 'identity_verified', value: true, source: 'kyc_provider', age_days: 1 },
      { obs_id: 'O5', feature: 'sanctions_hit', value: false, source: 'kyc_provider', age_days: 1 },
      { obs_id: 'O6', feature: 'requested_amount', value: 50000, source: 'applicant_self_report', age_days: 2 },
      { obs_id: 'O7', feature: 'employment_years', value: 5, source: 'applicant_self_report', age_days: 2 },
      { obs_id: 'O8', feature: 'prior_defaults', value: 0, source: 'credit_bureau', age_days: 5 },
      { obs_id: 'O9', feature: 'collateral_value', value: 40000, source: 'applicant_self_report', age_days: 2 },
    ];

    if (preset === 'sanctions') {
      setCaseId(nextCaseId(existingIds, 'SANC'));
      setObservations(base.map((o) => (o.feature === 'sanctions_hit' ? { ...o, value: true } : o)));
    } else if (preset === 'missing_kyc') {
      setCaseId(nextCaseId(existingIds, 'NOID'));
      setObservations(base.map((o) => (o.feature === 'identity_verified' ? { ...o, value: false } : o)));
    } else if (preset === 'amount_limit') {
      setCaseId(nextCaseId(existingIds, 'AMT'));
      setObservations(base.map((o) => (o.feature === 'requested_amount' ? { ...o, value: 320000 } : o)));
    } else {
      setCaseId(nextCaseId(existingIds, 'CLEAN'));
      setObservations(base);
    }
  };

  const handleGenerateWorld = async () => {
    setError(null);
    try {
      const res = await api.generateWorldCase();
      setObservations(res.observations);
      setWorldTruth(res.actual_good);
      setRevealTruth(false);
      setCaseId(nextCaseId(existingIds, 'WORLD'));
      setShowBuilder(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate synthetic case');
    }
  };

  const handleRunDemoNow = async () => {
    setSubmitting(true);
    setError(null);
    try {
      const bundle = await api.runDemoCase('DEMO-001');
      onCaseUpdate(bundle);
      const nextIds = Array.from(new Set([...existingIds, bundle.trace.case_id]));
      if (nextIds.includes(caseId)) {
        setCaseId(nextCaseId(nextIds, 'CASE'));
      }
      setShowBuilder(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to run DEMO-001');
    } finally {
      setSubmitting(false);
    }
  };

  const activeEngineVer = meta.engine_version ?? meta.snapshot.version;

  const handleDecide = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmedId = caseId.trim();
    if (!trimmedId) {
      setError('case_id must be a non-empty string.');
      return;
    }
    if (observations.length === 0) {
      setError('Add at least one observation before evaluating.');
      return;
    }
    for (let i = 0; i < observations.length; i += 1) {
      const obs = observations[i];
      if (!obs.source?.trim()) {
        setError(`Observation #${i + 1} must specify a source.`);
        return;
      }
      const spec = meta.specs[obs.feature];
      if (spec?.kind !== 'bool') {
        const num = Number(obs.value);
        if (!Number.isFinite(num) || num < 0) {
          setError(`Observation ${obs.obs_id || `#${i + 1}`} (${obs.feature}) must be a finite non-negative number.`);
          return;
        }
      }
      const age = Number(obs.age_days ?? 0);
      if (!Number.isFinite(age) || age < 0) {
        setError(`Observation ${obs.obs_id || `#${i + 1}`} age_days must be >= 0.`);
        return;
      }
    }

    setSubmitting(true);
    setError(null);
    try {
      const bundle = await api.decide(trimmedId, observations, { product, channel });
      onCaseUpdate(bundle);
      setCaseId(nextCaseId([...existingIds, trimmedId], 'CASE'));
      setShowBuilder(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Decision evaluation failed');
    } finally {
      setSubmitting(false);
    }
  };

  const updateObs = (idx: number, patch: Partial<ObservationInput>) => {
    setObservations((prev) =>
      prev.map((item, i) => {
        if (i !== idx) return item;
        const next = { ...item, ...patch };
        if (patch.feature && patch.feature !== item.feature) {
          const spec = meta.specs[patch.feature];
          if (spec?.kind === 'bool') {
            next.value = false;
          } else if (typeof next.value === 'boolean') {
            next.value = 0;
          }
        }
        return next;
      })
    );
  };

  const addObs = () => {
    const nextNum = observations.length + 1;
    setObservations((prev) => [
      ...prev,
      {
        obs_id: `O${nextNum}`,
        feature: 'credit_score',
        value: 680,
        source: 'credit_bureau',
        age_days: 5,
      },
    ]);
  };

  const removeObs = (idx: number) => {
    setObservations((prev) => prev.filter((_, i) => i !== idx));
  };

  return (
    <div className="space-y-6">
      {/* Workspace Action & Case Directory Bar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleRunDemoNow}
              disabled={submitting}
              className="inline-flex items-center gap-2 rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 px-4 py-2 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" />
              <span>Run DEMO-001</span>
            </button>

            <button
              type="button"
              onClick={handleGenerateWorld}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/70 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Shuffle className="w-3.5 h-3.5" />
              <span>Sample Synthetic Case</span>
            </button>

            <button
              type="button"
              onClick={() => setShowBuilder((v) => !v)}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/70 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>{showBuilder ? 'Hide Case Builder' : 'Edit / New Case'}</span>
            </button>

            {meta.cases.length >= 2 && (
              <button
                type="button"
                onClick={() => setCompareOpen(true)}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/70 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <ArrowLeftRight className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
                <span>Compare Traces</span>
              </button>
            )}
          </div>

          {meta.cases.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-xs min-w-0 max-w-full">
              <label htmlFor="case-search" className="text-slate-500 dark:text-slate-400 whitespace-nowrap">
                Cases ({caseSearch.trim() || actionFilter !== 'ALL' ? `${filteredCases.length}/${meta.cases.length}` : meta.cases.length}):
              </label>
              <div className="relative w-full sm:w-48">
                <Search className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  id="case-search"
                  type="text"
                  value={caseSearch}
                  onChange={(e) => {
                    setCaseSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Search ID, action, outcome..."
                  aria-label="Filter audited cases by ID or summary"
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pl-8 pr-7 py-1.5 text-xs text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
                {caseSearch && (
                  <button
                    type="button"
                    onClick={() => {
                      setCaseSearch('');
                      setPage(1);
                    }}
                    aria-label="Clear case search"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <select
                id="case-select"
                aria-label="Select audited case"
                value={activeInFiltered ? activeCaseId : ''}
                onChange={(e) => e.target.value && onSelectCaseId(e.target.value)}
                disabled={filteredCases.length === 0}
                className="w-full sm:w-auto max-w-full min-w-0 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500 disabled:opacity-60"
              >
                {filteredCases.length === 0 ? (
                  <option value="">No matching cases</option>
                ) : (
                  <>
                    {!activeInFiltered && (
                      <option value="" disabled>
                        Select matching case ({filteredCases.length})...
                      </option>
                    )}
                    {filteredCases.map((c) => (
                      <option key={c.case_id} value={c.case_id}>
                        {c.case_id} · {c.action} (p={c.p_good.toFixed(2)}, v{c.model_version})
                        {c.has_outcome ? ` · ${c.outcome?.classification}` : ''}
                      </option>
                    ))}
                  </>
                )}
              </select>
            </div>
          )}
        </div>

        {/* Interactive Filter Tabs + Paginated Ledger Strip */}
        {meta.cases.length > 0 && (
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 overflow-x-auto">
                {(['ALL', 'APPROVE', 'DENY', 'ESCALATE', 'CONFLICT'] as const).map((flt) => (
                  <button
                    key={flt}
                    type="button"
                    onClick={() => {
                      setActionFilter(flt);
                      setPage(1);
                    }}
                    className={`px-2.5 py-1 text-[11px] font-medium rounded-md whitespace-nowrap cursor-pointer ${
                      actionFilter === flt
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {flt}
                  </button>
                ))}
              </div>

              {filteredCases.length > PAGE_SIZE && (
                <div className="flex items-center gap-2 text-xs font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    aria-label="Previous cases page"
                    className="p-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <span>
                    Page {safePage} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    aria-label="Next cases page"
                    className="p-1 rounded border border-slate-200 dark:border-slate-700 disabled:opacity-40 cursor-pointer"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>

            {pagedCases.length > 0 && (
              <div className="flex flex-wrap gap-2 text-xs font-mono">
                {pagedCases.map((c) => {
                  const isActive = c.case_id === activeCaseId;
                  return (
                    <button
                      key={c.case_id}
                      type="button"
                      onClick={() => onSelectCaseId(c.case_id)}
                      className={`px-2.5 py-1.5 rounded-lg border text-left transition-colors cursor-pointer ${
                        isActive
                          ? 'border-teal-600 dark:border-teal-400 bg-teal-50/70 dark:bg-teal-950/30 text-teal-900 dark:text-teal-200 font-semibold'
                          : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {c.case_id} · {c.action} ({c.p_good.toFixed(2)})
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Collapsible Observation Builder */}
      {showBuilder && (
        <form
          onSubmit={handleDecide}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5"
        >
            <div className="flex flex-wrap items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Case Evidence Builder · Active Model v{activeEngineVer}
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Configure multi-source synthetic evidence and commit custom cases directly to the audit chain.
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: 'demo', label: 'DEMO-001' },
                    { id: 'clean', label: 'Clean Approve' },
                    { id: 'sanctions', label: 'Sanctions (P-001)' },
                    { id: 'missing_kyc', label: 'Identity Unverified (P-003)' },
                    { id: 'amount_limit', label: 'Amount Limit (P-004)' },
                  ] as const
                ).map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => loadPreset(p.id)}
                    className="rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>

            {worldTruth !== null && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 px-4 py-2.5 text-xs">
                <span className="text-slate-700 dark:text-slate-300">
                  Synthetic world case loaded.{' '}
                  {revealTruth ? (
                    <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                      Latent ground truth: {worldTruth ? 'GOOD (repaid)' : 'DEFAULT'}
                    </span>
                  ) : (
                    <span>Latent ground truth hidden until revealed.</span>
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => setRevealTruth((r) => !r)}
                  className="inline-flex items-center gap-1.5 font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
                >
                  {revealTruth ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  <span>{revealTruth ? 'Hide Truth' : 'Reveal Ground Truth'}</span>
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  case_id
                </label>
                <input
                  type="text"
                  value={caseId}
                  onChange={(e) => setCaseId(e.target.value)}
                  required
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  context.product
                </label>
                <input
                  type="text"
                  value={product}
                  onChange={(e) => setProduct(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">
                  context.channel
                </label>
                <input
                  type="text"
                  value={channel}
                  onChange={(e) => setChannel(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500"
                />
              </div>
            </div>

            {/* Observations Table */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                  Observations ({observations.length})
                </span>
                <button
                  type="button"
                  onClick={addObs}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Observation</span>
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-mono">
                      <th className="py-2 pr-2 font-medium">obs_id</th>
                      <th className="py-2 px-2 font-medium">feature</th>
                      <th className="py-2 px-2 font-medium">value</th>
                      <th className="py-2 px-2 font-medium">source</th>
                      <th className="py-2 px-2 font-medium w-24">age_days</th>
                      <th className="py-2 px-2 font-medium">tier</th>
                      <th className="py-2 pl-2 text-right font-medium w-10"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {observations.map((obs, idx) => {
                      const spec = meta.specs[obs.feature];
                      const isBool = spec?.kind === 'bool';
                      const knownSources = Array.from(
                        new Set([...DEFAULT_SOURCES, ...Object.keys(meta.snapshot.source_reliability), obs.source])
                      );
                      const tierHint = SOURCE_TIER_HINTS[obs.source] || 'Unverified';
                      return (
                        <tr key={`${obs.obs_id}-${idx}`}>
                          <td className="py-2 pr-2">
                            <input
                              type="text"
                              value={obs.obs_id || ''}
                              onChange={(e) => updateObs(idx, { obs_id: e.target.value })}
                              className="w-16 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-1.5 font-mono text-xs text-slate-900 dark:text-slate-100"
                            />
                          </td>
                          <td className="py-2 px-2">
                            <select
                              value={obs.feature}
                              onChange={(e) => updateObs(idx, { feature: e.target.value })}
                              className="w-full min-w-[155px] rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-1.5 font-mono text-xs text-slate-900 dark:text-slate-100"
                            >
                              {featureNames.map((f) => (
                                <option key={f} value={f}>
                                  {f}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="py-2 px-2">
                            {isBool ? (
                              <select
                                value={String(Boolean(obs.value))}
                                onChange={(e) => updateObs(idx, { value: e.target.value === 'true' })}
                                className="w-full min-w-[100px] rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-1.5 font-mono text-xs text-slate-900 dark:text-slate-100"
                              >
                                <option value="true">True</option>
                                <option value="false">False</option>
                              </select>
                            ) : (
                              <input
                                type="number"
                                step="any"
                                min="0"
                                value={typeof obs.value === 'number' ? obs.value : 0}
                                onChange={(e) => updateObs(idx, { value: Number(e.target.value) })}
                                className="w-full min-w-[100px] rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-1.5 font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100"
                              />
                            )}
                          </td>
                          <td className="py-2 px-2">
                            <select
                              value={obs.source}
                              onChange={(e) => updateObs(idx, { source: e.target.value })}
                              className="w-full min-w-[175px] rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-1.5 font-mono text-xs text-slate-900 dark:text-slate-100"
                            >
                              {knownSources.map((s) => {
                                const rel = meta.snapshot.source_reliability[s];
                                return (
                                  <option key={s} value={s}>
                                    {s}
                                    {rel !== undefined ? ` (${rel.toFixed(2)})` : ''}
                                  </option>
                                );
                              })}
                            </select>
                          </td>
                          <td className="py-2 px-2">
                            <input
                              type="number"
                              min="0"
                              step="1"
                              value={obs.age_days ?? 0}
                              onChange={(e) => updateObs(idx, { age_days: Math.max(0, Number(e.target.value)) })}
                              className="w-20 rounded-md border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-2 py-1.5 font-mono text-xs tabular-nums text-slate-900 dark:text-slate-100"
                            />
                          </td>
                          <td className="py-2 px-2 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            {tierHint}
                          </td>
                          <td className="py-2 pl-2 text-right">
                            <button
                              type="button"
                              onClick={() => removeObs(idx)}
                              aria-label="Remove observation"
                              className="p-1.5 rounded-md text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {error && <p className="text-xs text-red-600 dark:text-red-400 font-medium">{error}</p>}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Missing features (e.g., omitted <span className="font-mono">collateral_value</span>) automatically widen uncertainty.
              </span>
              <button
                type="submit"
                disabled={submitting || observations.length === 0}
                className="inline-flex items-center gap-2 rounded-lg bg-slate-900 dark:bg-slate-100 px-5 py-2.5 text-xs font-semibold text-white dark:text-slate-900 hover:opacity-90 transition-opacity whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{submitting ? 'Evaluating...' : 'Evaluate Decision'}</span>
              </button>
            </div>
          </form>
        )}

      {/* Case Load Error Banner */}
      {caseLoadError && (
        <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-4 text-xs text-red-700 dark:text-red-300 flex flex-wrap items-center justify-between gap-3">
          <span>Unable to load selected decision trace: {caseLoadError}</span>
          <div className="flex items-center gap-2">
            {onRetryCase && (
              <button
                type="button"
                onClick={onRetryCase}
                className="rounded-md border border-red-300 dark:border-red-800 bg-white dark:bg-slate-900 px-3 py-1 font-medium hover:bg-red-100 dark:hover:bg-red-900/40 cursor-pointer"
              >
                Retry Load
              </button>
            )}
            <button
              type="button"
              onClick={handleRunDemoNow}
              disabled={submitting}
              className="rounded-md bg-teal-700 hover:bg-teal-800 px-3 py-1 font-medium text-white cursor-pointer disabled:opacity-50"
            >
              Run DEMO-001
            </button>
          </div>
        </div>
      )}

      {/* Active Case Trace or Loading / Empty State */}
      {loadingCase && !activeBundle ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-10 text-center space-y-3">
          <div className="h-5 w-48 mx-auto rounded bg-slate-200 dark:bg-slate-800 animate-pulse" />
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Loading audited decision trace, evidence contributions, and provenance graph...
          </p>
        </div>
      ) : activeBundle ? (
        <div className="relative space-y-3">
          {loadingCase && (
            <div className="rounded-lg border border-teal-200 dark:border-teal-900/60 bg-teal-50/70 dark:bg-teal-950/30 px-4 py-2 text-xs text-teal-800 dark:text-teal-300">
              Switching decision trace...
            </div>
          )}
          <TraceInspector
            key={activeBundle.trace.trace_id}
            bundle={activeBundle}
            engineVersion={activeEngineVer}
            onOutcomeRecorded={(updated) => onCaseUpdate(updated)}
          />
        </div>
      ) : (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/60 p-10 text-center space-y-3">
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            No Audited Decision Selected
          </h3>
          <p className="text-sm text-slate-600 dark:text-slate-400 max-w-lg mx-auto">
            {meta.cases.length > 0
              ? 'Select a case from the ledger above, run DEMO-001, or compose a custom observation set.'
              : 'Run DEMO-001 to inspect conflicting credit and income evidence with missing collateral, or compose a custom observation set above.'}
          </p>
          <div className="pt-2 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={handleRunDemoNow}
              disabled={submitting}
              className="inline-flex items-center gap-2 rounded-lg bg-teal-700 hover:bg-teal-800 px-4 py-2 text-xs font-medium text-white cursor-pointer disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{submitting ? 'Running DEMO-001...' : 'Run DEMO-001'}</span>
            </button>
            {meta.cases.length > 0 && (
              <button
                type="button"
                onClick={() => onSelectCaseId(meta.cases[0].case_id)}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-4 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/70 cursor-pointer"
              >
                <span>Load {meta.cases[0].case_id}</span>
              </button>
            )}
          </div>
        </div>
      )}

      <TraceCompareModal
        open={compareOpen}
        cases={meta.cases}
        initialCaseA={activeCaseId || meta.cases[0]?.case_id}
        initialCaseB={meta.cases.find((c) => c.case_id !== activeCaseId)?.case_id}
        onClose={() => setCompareOpen(false)}
      />
    </div>
  );
};
