import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Database,
  Download,
  FileText,
  FlaskConical,
  Info,
  Lock,
  Play,
  Scale,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { api } from '../api/client';
import type {
  ValidationFairnessAudit,
  ValidationInspectResponse,
  ValidationModelResult,
  ValidationReport,
} from '../types/trustchain';

const MODEL_COLORS: Record<string, string> = {
  majority_class: '#94a3b8',
  logistic_regression: '#3b82f6',
  gbdt_baseline: '#14b8a6',
  trustchain_adapter: '#f59e0b',
};

function pct(v: number | null | undefined, digits = 2): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  return `${(v * 100).toFixed(digits)}%`;
}

function num(v: number | null | undefined, digits = 4): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  return v.toFixed(digits);
}

function signedNum(v: number | null | undefined, digits = 4): string {
  if (v === null || v === undefined || Number.isNaN(v)) return '—';
  return `${v >= 0 ? '+' : ''}${v.toFixed(digits)}`;
}

function ciBracket(ci: [number, number] | null | undefined, digits = 4, asPct = false): string {
  if (!ci) return '';
  if (asPct) return `[${(ci[0] * 100).toFixed(1)}%, ${(ci[1] * 100).toFixed(1)}%]`;
  return `[${ci[0].toFixed(digits)}, ${ci[1].toFixed(digits)}]`;
}

function downloadBlob(content: string, filename: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

const CalibrationPlotSVG: React.FC<{ models: ValidationModelResult[] }> = ({ models }) => {
  const W = 520;
  const H = 280;
  const PAD = 42;
  const innerW = W - PAD * 2;
  const innerH = H - PAD * 2;

  const toX = (p: number) => PAD + p * innerW;
  const toY = (p: number) => H - PAD - p * innerH;

  return (
    <div className="w-full overflow-x-auto">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="w-full max-w-[540px] h-auto select-none"
        role="img"
        aria-label="Calibration reliability curves for tested models"
      >
        {/* Grid lines */}
        {[0, 0.25, 0.5, 0.75, 1.0].map((v) => (
          <g key={v}>
            <line
              x1={toX(0)}
              y1={toY(v)}
              x2={toX(1)}
              y2={toY(v)}
              stroke="currentColor"
              className="text-slate-200 dark:text-slate-800"
              strokeWidth={1}
            />
            <line
              x1={toX(v)}
              y1={toY(0)}
              x2={toX(v)}
              y2={toY(1)}
              stroke="currentColor"
              className="text-slate-200 dark:text-slate-800"
              strokeWidth={1}
            />
            <text
              x={toX(0) - 8}
              y={toY(v) + 4}
              textAnchor="end"
              className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono"
            >
              {v.toFixed(2)}
            </text>
            <text
              x={toX(v)}
              y={toY(0) + 15}
              textAnchor="middle"
              className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono"
            >
              {v.toFixed(2)}
            </text>
          </g>
        ))}

        {/* Diagonal ideal calibration line */}
        <line
          x1={toX(0)}
          y1={toY(0)}
          x2={toX(1)}
          y2={toY(1)}
          stroke="currentColor"
          className="text-slate-400 dark:text-slate-600"
          strokeDasharray="4 4"
          strokeWidth={1.5}
        />

        {/* Model calibration curves */}
        {models.map((m) => {
          const pts = m.reliability_diagram.filter(
            (b) => b.n >= 10 && b.mean_pred !== null && b.observed_default_rate !== null
          );
          if (pts.length === 0) return null;
          const color = MODEL_COLORS[m.model_id] || '#64748b';
          const pathD = pts
            .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${toX(pt.mean_pred!)} ${toY(pt.observed_default_rate!)}`)
            .join(' ');
          return (
            <g key={m.model_id}>
              <path d={pathD} fill="none" stroke={color} strokeWidth={2.2} />
              {pts.map((pt) => (
                <circle
                  key={`${m.model_id}-${pt.bin}`}
                  cx={toX(pt.mean_pred!)}
                  cy={toY(pt.observed_default_rate!)}
                  r={3.5}
                  fill={color}
                >
                  <title>
                    {`${m.model_name} [${pt.bin}]: pred=${pt.mean_pred?.toFixed(3)}, obs=${pt.observed_default_rate?.toFixed(3)} (n=${pt.n})`}
                  </title>
                </circle>
              ))}
            </g>
          );
        })}

        <text
          x={W / 2}
          y={H - 6}
          textAnchor="middle"
          className="fill-slate-600 dark:fill-slate-400 text-[10px] font-medium"
        >
          Mean Predicted Default Probability
        </text>
        <text
          x={12}
          y={H / 2}
          textAnchor="middle"
          transform={`rotate(-90 12 ${H / 2})`}
          className="fill-slate-600 dark:fill-slate-400 text-[10px] font-medium"
        >
          Observed Default Fraction
        </text>
      </svg>
    </div>
  );
};

export const ValidationLabView: React.FC = () => {
  const [inspectData, setInspectData] = useState<ValidationInspectResponse | null>(null);
  const [report, setReport] = useState<ValidationReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [seedInput, setSeedInput] = useState(42);
  const [error, setError] = useState<string | null>(null);
  const [selectedCmModelId, setSelectedCmModelId] = useState<string>('trustchain_adapter');
  const [fairnessModelKey, setFairnessModelKey] = useState<string>('trustchain_adapter_3way');
  const [fairnessAttr, setFairnessAttr] = useState<string>('SEX');

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await api.getValidationInspect();
        if (!active) return;
        setInspectData(res);
        if (res.cached_report) {
          setReport(res.cached_report);
        }
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Failed to inspect dataset');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const handleRunValidation = async () => {
    setRunning(true);
    setError(null);
    try {
      const next = await api.runValidation(seedInput);
      setReport(next);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Validation run failed');
    } finally {
      setRunning(false);
    }
  };

  if (loading) {
    return (
      <div className="space-y-4">
        <div className="h-24 rounded-xl bg-slate-200/70 dark:bg-slate-800/60 animate-pulse" />
        <div className="h-72 rounded-xl bg-slate-200/70 dark:bg-slate-800/60 animate-pulse" />
      </div>
    );
  }

  const inspection = report?.dataset_inspection || inspectData?.inspection;
  const selectedCmModel = report?.models.find((m) => m.model_id === selectedCmModelId) || report?.models[0];
  const activeFairnessAudit: ValidationFairnessAudit | undefined = report?.fairness_audit?.[fairnessModelKey];
  const activeAttrFairness = activeFairnessAudit?.attributes?.[fairnessAttr];

  return (
    <div className="space-y-6">
      {/* Header & Isolation / Scope Banner */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2.5">
              <FlaskConical className="w-5 h-5 text-teal-600 dark:text-teal-400" />
              <h1 className="font-display text-lg font-bold text-slate-900 dark:text-slate-100">
                Real-World Validation Lab
              </h1>
              <span className="font-mono text-[11px] font-medium text-teal-700 dark:text-teal-400">
                · ISOLATED HARNESS (SEED {seedInput})
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400 max-w-3xl">
              Evaluates historical 2005 Taiwanese credit-card default records using strictly 19 behavioral and financial
              features under grouped stratified splitting (70/15/15) with post-hoc demographic fairness auditing.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300">
              <span>Seed:</span>
              <input
                type="number"
                min={0}
                max={999999}
                value={seedInput}
                onChange={(e) => setSeedInput(Math.max(0, Number(e.target.value) || 0))}
                className="w-20 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2 py-1.5 text-xs font-mono tabular-nums"
              />
            </label>

            <button
              type="button"
              onClick={handleRunValidation}
              disabled={running}
              className="inline-flex items-center gap-2 rounded-lg bg-teal-600 hover:bg-teal-700 text-white px-4 py-2 text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{running ? 'Running 30k Benchmark...' : report ? 'Re-Run Validation' : 'Run Validation Suite'}</span>
            </button>

            {report && (
              <>
                <button
                  type="button"
                  onClick={() =>
                    downloadBlob(
                      JSON.stringify(report, null, 2),
                      `trustchain_validation_seed${report.reproducibility.seed}.json`,
                      'application/json'
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>JSON</span>
                </button>
                <button
                  type="button"
                  onClick={() =>
                    downloadBlob(
                      report.markdown_report,
                      `trustchain_validation_seed${report.reproducibility.seed}.md`,
                      'text/markdown'
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Report .md</span>
                </button>
              </>
            )}
          </div>
        </div>

        {error && (
          <div className="rounded-lg border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-3 text-xs text-red-700 dark:text-red-300">
            {error}
          </div>
        )}
      </div>

      {/* Benchmark & Validation Scope (Calm Boundary & Architecture Separation) */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Info className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
          <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Benchmark &amp; Validation Scope
          </h2>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3.5 space-y-1">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              Historical Benchmark Context
            </div>
            <p>
              Retrospective validation on a historical real-world credit-default benchmark (UCI Taiwan 2005). The
              experiment demonstrates model evaluation and decision-accountability capabilities; it does not establish
              deployment performance on Indian lending portfolios.
            </p>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-3.5 space-y-1">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              Isolated 19-Feature Adapter vs. Full TrustChainEngine
            </div>
            <p>
              This benchmark evaluates an <strong>isolated 19-feature behavioral adapter</strong> alongside Logistic
              Regression and Histogram GBDT baselines without touching <span className="font-mono">TrustChainEngine</span>{' '}
              weights, compliance rules (<span className="font-mono">P-001..P-007</span>), multi-source conflict logic, or
              the production SHA-256 audit ledger.
            </p>
          </div>
        </div>
      </section>

      {/* Dataset Inspection & Leakage Guards */}
      {inspection && (
        <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Database className="w-4 h-4 text-teal-600 dark:text-teal-400" />
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Dataset Inspection & Leakage Guards
              </h2>
            </div>
            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
              SHA-256: {inspection.dataset_sha256.slice(0, 16)}…
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Records × Columns</div>
              <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {inspection.rows_count.toLocaleString()} × {inspection.columns_count}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Default Rate (Y=1)</div>
              <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-amber-700 dark:text-amber-400">
                {pct(inspection.class_balance.default_rate)} ({inspection.class_balance.default_1.toLocaleString()})
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Missing / Non-Int</div>
              <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                {inspection.missing_values_count} / {inspection.non_integer_values_count}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Unique 19-Feat Profiles</div>
              <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {inspection.unique_19_feature_profiles.toLocaleString()}
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Duplicates Isolated</div>
              <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {inspection.extra_duplicate_19_feature_rows} rows ({inspection.repeated_19_feature_profiles} grps)
              </div>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Undoc Codes / Neg Bills</div>
              <div className="mt-1 font-mono text-sm font-semibold tabular-nums text-slate-900 dark:text-slate-100">
                {inspection.anomalies.education_undocumented_codes_count + inspection.anomalies.marriage_undocumented_codes_count} / {inspection.anomalies.negative_bill_rows_count}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 text-xs">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 space-y-1.5">
              <div className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                <span>Primary Behavioral Inputs (19)</span>
              </div>
              <p className="font-mono text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                {inspection.behavioral_features.join(', ')}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 space-y-1.5">
              <div className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
                <span>Fairness-Only Quarantine (4)</span>
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                <span className="font-mono font-semibold">{inspection.sensitive_attributes_quarantined.join(', ')}</span> —
                excluded from all model feature matrices; held out strictly for post-hoc subgroup fairness evaluation.
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 space-y-1.5">
              <div className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1.5">
                <ShieldAlert className="w-3.5 h-3.5 text-red-600 dark:text-red-400" />
                <span>Excluded Key & Dual Header</span>
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
                <span className="font-mono font-semibold">{inspection.excluded_identifier}</span> excluded from features;
                row 1 code header (<span className="font-mono">X1..Y</span>) stripped; grouped splitting eliminates
                cross-split profile leakage.
              </p>
            </div>
          </div>
        </section>
      )}

      {!report ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0D1321] p-8 text-center space-y-3">
          <div className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
            Validation Suite Ready — No Fabricated or Cached Results Yet
          </div>
          <p className="text-xs text-slate-500 dark:text-slate-400 max-w-xl mx-auto">
            Click <strong>Run Validation Suite</strong> above to execute the reproducible grouped 70/15/15 split (`seed={seedInput}`),
            train all 4 models strictly on Train, calibrate on Calibration, evaluate the locked Test set once, and compute
            post-hoc demographic fairness audits.
          </p>
        </div>
      ) : (
        <>
          {/* Held-Out Test Model Comparison */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Held-Out Test Model Comparison (Measured Once on Locked 15% Test Set, n={report.reproducibility.split_summary.splits.test.rows.toLocaleString()})
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Executed in {(report.duration_ms / 1000).toFixed(2)}s • Target: Next-Month Default (Y=1) • Calibration fit on Validation split
                </p>
              </div>
              <span className="font-mono text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                {report.measurement_status}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                    <th className="py-2 pr-3 font-medium">Model</th>
                    <th className="py-2 px-2 font-medium text-right">PR-AUC (95% CI)</th>
                    <th className="py-2 px-2 font-medium text-right">ROC-AUC (95% CI)</th>
                    <th className="py-2 px-2 font-medium text-right">F1</th>
                    <th className="py-2 px-2 font-medium text-right">Pop Acc</th>
                    <th className="py-2 px-2 font-medium text-right">Brier (95% CI)</th>
                    <th className="py-2 px-2 font-medium text-right">ECE</th>
                    <th className="py-2 px-2 font-medium text-right" title="Approved-case default rate: defaults among predicted-approved accounts">
                      Appr Def Rate
                    </th>
                    <th className="py-2 pl-2 font-medium text-right" title="Binary false positive rate: FP_def / (FP_def + TN_good)">
                      Binary FPR
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 font-mono tabular-nums">
                  {report.models.map((m) => (
                    <tr
                      key={m.model_id}
                      onClick={() => setSelectedCmModelId(m.model_id)}
                      className={`cursor-pointer transition-colors ${
                        selectedCmModelId === m.model_id
                          ? 'bg-teal-50/60 dark:bg-teal-950/25'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-900/50'
                      }`}
                    >
                      <td className="py-2.5 pr-3 font-sans font-medium text-slate-900 dark:text-slate-100">
                        <div className="flex items-center gap-2">
                          <span
                            className="w-2.5 h-2.5 rounded-xs shrink-0"
                            style={{ backgroundColor: MODEL_COLORS[m.model_id] || '#64748b' }}
                          />
                          <span>{m.model_name}</span>
                        </div>
                      </td>
                      <td className="py-2.5 px-2 text-right align-top">
                        <div>{num(m.metrics.pr_auc)}</div>
                        {m.bootstrap_ci_95 && (
                          <div className="text-[10px] text-slate-500">{ciBracket(m.bootstrap_ci_95.pr_auc.ci_95)}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-2 text-right align-top">
                        <div>{num(m.metrics.roc_auc)}</div>
                        {m.bootstrap_ci_95 && (
                          <div className="text-[10px] text-slate-500">{ciBracket(m.bootstrap_ci_95.roc_auc.ci_95)}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-2 text-right align-top font-semibold">{num(m.metrics.f1)}</td>
                      <td className="py-2.5 px-2 text-right align-top">{pct(m.metrics.accuracy)}</td>
                      <td className="py-2.5 px-2 text-right align-top">
                        <div>{num(m.metrics.brier_score)}</div>
                        {m.bootstrap_ci_95 && (
                          <div className="text-[10px] text-slate-500">{ciBracket(m.bootstrap_ci_95.brier_score.ci_95)}</div>
                        )}
                      </td>
                      <td className="py-2.5 px-2 text-right align-top">{num(m.metrics.ece)}</td>
                      <td className="py-2.5 px-2 text-right align-top">{pct(m.metrics.false_approval_rate)}</td>
                      <td className="py-2.5 pl-2 text-right align-top">{pct(m.metrics.false_positive_rate_default)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {report.model_comparisons && Object.keys(report.model_comparisons).length > 0 && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 space-y-2.5 bg-slate-50/50 dark:bg-slate-900/30">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                    Paired Bootstrap Model Comparisons (1,000 Resamples on Held-Out Test)
                  </h3>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400">
                    Positive Delta PR/ROC favors Model A; negative Delta Brier favors Model A
                  </span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                        <th className="py-1.5 pr-3 font-medium">Paired Difference (Model A − Model B)</th>
                        <th className="py-1.5 px-2 font-medium text-right">Delta PR-AUC [95% CI]</th>
                        <th className="py-1.5 px-2 font-medium text-right">Delta ROC-AUC [95% CI]</th>
                        <th className="py-1.5 pl-2 font-medium text-right">Delta Brier [95% CI]</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70 font-mono tabular-nums">
                      {Object.entries(report.model_comparisons).map(([key, c]) => (
                        <tr key={key}>
                          <td className="py-2 pr-3 font-sans text-slate-800 dark:text-slate-200">{c.label}</td>
                          <td className="py-2 px-2 text-right">
                            <span>{signedNum(c.delta_pr_auc.estimate)}</span>{' '}
                            <span className="text-[10px] text-slate-500">
                              [{signedNum(c.delta_pr_auc.ci_95[0])}, {signedNum(c.delta_pr_auc.ci_95[1])}]
                            </span>
                          </td>
                          <td className="py-2 px-2 text-right">
                            <span>{signedNum(c.delta_roc_auc.estimate)}</span>{' '}
                            <span className="text-[10px] text-slate-500">
                              [{signedNum(c.delta_roc_auc.ci_95[0])}, {signedNum(c.delta_roc_auc.ci_95[1])}]
                            </span>
                          </td>
                          <td className="py-2 pl-2 text-right">
                            <span>{signedNum(c.delta_brier_score.estimate)}</span>{' '}
                            <span className="text-[10px] text-slate-500">
                              [{signedNum(c.delta_brier_score.ci_95[0])}, {signedNum(c.delta_brier_score.ci_95[1])}]
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Empirical observation: Histogram GBDT (28 Trees) leads predictive discrimination (ROC-AUC and PR-AUC, 95% CI excludes 0).
                  TrustChain&apos;s isolated adapter trades top-rank flexibility for explainable signal attribution, epistemic tension bounds, and abstention-gated lower approved-case default rate.
                </p>
              </div>
            )}

            {/* Selected Model Confusion Matrix & 3-Way TrustChain Adapter Summary */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2">
              {selectedCmModel && (
                <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                      Binary Confusion Matrix (Full Population n={selectedCmModel.n_test.toLocaleString()}) — {selectedCmModel.model_name}
                    </span>
                    <span className="font-mono text-[11px] text-slate-500">
                      thr = {selectedCmModel.threshold.toFixed(2)}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 text-xs font-mono tabular-nums">
                    <div className="rounded-md bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900/50 p-2.5">
                      <div className="font-sans text-[11px] text-slate-600 dark:text-slate-400">TN (Approved & Repaid)</div>
                      <div className="text-base font-bold text-emerald-800 dark:text-emerald-300">
                        {selectedCmModel.confusion_matrix.tn_predicted_good_actual_good.toLocaleString()}
                      </div>
                    </div>
                    <div className="rounded-md bg-amber-50/70 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/50 p-2.5">
                      <div className="font-sans text-[11px] text-slate-600 dark:text-slate-400">FP (False Alarm / Actual Good)</div>
                      <div className="text-base font-bold text-amber-800 dark:text-amber-300">
                        {selectedCmModel.confusion_matrix.fp_predicted_default_actual_good.toLocaleString()}
                      </div>
                    </div>
                    <div className="rounded-md bg-red-50/70 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 p-2.5">
                      <div className="font-sans text-[11px] text-slate-600 dark:text-slate-400">FN (Approved-Case Default)</div>
                      <div className="text-base font-bold text-red-700 dark:text-red-300">
                        {selectedCmModel.confusion_matrix.fn_predicted_good_actual_default.toLocaleString()}
                      </div>
                    </div>
                    <div className="rounded-md bg-teal-50/70 dark:bg-teal-950/30 border border-teal-200 dark:border-teal-900/50 p-2.5">
                      <div className="font-sans text-[11px] text-slate-600 dark:text-slate-400">TP (Flagged Default & Defaulted)</div>
                      <div className="text-base font-bold text-teal-800 dark:text-teal-300">
                        {selectedCmModel.confusion_matrix.tp_predicted_default_actual_default.toLocaleString()}
                      </div>
                    </div>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                    Overall Population Acc: {pct(selectedCmModel.metrics.accuracy)} | Precision: {num(selectedCmModel.metrics.precision)} | Recall: {num(selectedCmModel.metrics.recall)}
                  </div>
                </div>
              )}

              {(() => {
                const tcM = report.models.find((m) => m.model_id === 'trustchain_adapter');
                const tw = tcM?.three_way_policy_metrics;
                if (!tw || !tcM) return null;
                const escOut = tw.escalation_outcomes;
                return (
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                        TrustChain Isolated Adapter — 3-Way Automated vs. Escalated Outcomes
                      </span>
                      <span className="font-mono text-[11px] text-teal-700 dark:text-teal-400">
                        Covered {pct(tw.automated_coverage_rate, 1)}
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-2 text-xs font-mono tabular-nums">
                      <div className="rounded-md border border-slate-200 dark:border-slate-800 p-2.5">
                        <div className="font-sans text-[11px] text-slate-500">APPROVE (Auto)</div>
                        <div className="text-sm font-bold text-emerald-700 dark:text-emerald-400">
                          {tw.approved_total.toLocaleString()}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          Appr Def Rate: {pct(tw.false_approval_rate)}
                        </div>
                      </div>
                      <div className="rounded-md border border-slate-200 dark:border-slate-800 p-2.5">
                        <div className="font-sans text-[11px] text-slate-500">DENY (Auto)</div>
                        <div className="text-sm font-bold text-red-700 dark:text-red-400">
                          {tw.denied_total.toLocaleString()}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          True Def: {tw.denied_default}/{tw.denied_total}
                        </div>
                      </div>
                      <div className="rounded-md border border-slate-200 dark:border-slate-800 p-2.5 bg-amber-50/40 dark:bg-amber-950/20">
                        <div className="font-sans text-[11px] text-slate-500">ESCALATE (Human)</div>
                        <div className="text-sm font-bold text-amber-700 dark:text-amber-400">
                          {tw.escalated_total.toLocaleString()}
                        </div>
                        <div className="text-[10px] text-slate-500">
                          Cohort Def Rate: {pct(tw.escalated_default_rate)}
                        </div>
                      </div>
                    </div>

                    <div className="rounded-md border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 p-2.5 text-[11px] space-y-1">
                      <div className="flex flex-wrap justify-between gap-2 font-mono">
                        <span>Automated Acc (Covered n={(tw.automated_decision_denominator ?? (tw.approved_total + tw.denied_total)).toLocaleString()}): <strong>{pct(tw.automated_accuracy)}</strong></span>
                        <span>Binary Pop Acc (All {tcM.n_test.toLocaleString()}): <strong>{pct(tw.overall_binary_accuracy_all_test ?? tcM.metrics.accuracy)}</strong></span>
                      </div>
                      {escOut && (
                        <div className="text-slate-600 dark:text-slate-400 leading-relaxed">
                          <strong>Escalation Cohort (Excluded from Automated Acc):</strong> {escOut.escalated_good} Good + {escOut.escalated_default} Default = {escOut.escalated_total} escalated
                          ({pct(escOut.escalated_default_rate)} observed default rate within escalated cohort = {escOut.risk_enrichment_ratio?.toFixed(2)}x Test base rate; capturing {pct(escOut.share_of_all_test_defaults)} of all test defaults).
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}
            </div>
          </section>

          {/* Calibration Plot & Escalation / Coverage Trade-off Table */}
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5 space-y-4">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Reliability & Calibration Curve (10 Probability Bins)
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Points closer to the dashed diagonal indicate well-calibrated predicted default probabilities.
                </p>
              </div>
              <CalibrationPlotSVG models={report.models} />
              <div className="flex flex-wrap gap-4 text-[11px] text-slate-600 dark:text-slate-300">
                {report.models.map((m) => (
                  <div key={m.model_id} className="inline-flex items-center gap-1.5">
                    <span
                      className="w-2.5 h-2.5 rounded-xs"
                      style={{ backgroundColor: MODEL_COLORS[m.model_id] || '#64748b' }}
                    />
                    <span>{m.model_name}</span>
                    <span className="font-mono text-slate-500">(ECE={num(m.metrics.ece)})</span>
                  </div>
                ))}
              </div>
            </section>

            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5 space-y-4">
              <div>
                <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Escalation / Coverage Trade-Offs (TrustChain Behavioural Adapter)
                </h2>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Tightening uncertainty floors reduces automated coverage while lowering the approved-case default rate among auto-approved accounts.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                      <th className="py-2 pr-2 font-medium">Policy Regime</th>
                      <th className="py-2 px-2 font-medium text-right">Coverage</th>
                      <th className="py-2 px-2 font-medium text-right">Escalated</th>
                      <th className="py-2 px-2 font-medium text-right">Appr Def Rate</th>
                      <th className="py-2 pl-2 font-medium text-right">Auto Acc</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 font-mono tabular-nums">
                    {report.escalation_coverage_tradeoffs.map((row) => (
                      <tr key={row.regime}>
                        <td className="py-2 pr-2 font-sans text-slate-800 dark:text-slate-200">{row.regime}</td>
                        <td className="py-2 px-2 text-right">{pct(row.coverage_rate, 1)}</td>
                        <td className="py-2 px-2 text-right">{pct(row.escalation_rate, 1)}</td>
                        <td className="py-2 px-2 text-right text-amber-700 dark:text-amber-400">{pct(row.false_approval_rate)}</td>
                        <td className="py-2 pl-2 text-right">{pct(row.automated_accuracy)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          </div>

          {/* Post-Hoc Fairness Audit */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <Scale className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                <div>
                  <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Post-Hoc Demographic Fairness Audit (Held-Out Test Set)
                  </h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    Sensitive attributes were strictly quarantined from training; subgroup disparities reflect observational correlations and sample sizes.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={fairnessModelKey}
                  onChange={(e) => setFairnessModelKey(e.target.value)}
                  className="rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs"
                >
                  <option value="trustchain_adapter_3way">TrustChain Adapter (3-Way Policy)</option>
                  <option value="gbdt_baseline">Histogram GBDT Baseline</option>
                  <option value="logistic_regression">L2 Logistic Regression</option>
                </select>
                <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5">
                  {['SEX', 'AGE', 'MARRIAGE', 'EDUCATION'].map((attr) => (
                    <button
                      key={attr}
                      type="button"
                      onClick={() => setFairnessAttr(attr)}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded-md cursor-pointer ${
                        fairnessAttr === attr
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {attr}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {activeAttrFairness && (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs">
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                    <div className="text-[11px] text-slate-500">Approval Gap (n≥100)</div>
                    <div className="mt-1 font-mono font-semibold tabular-nums">
                      {pct(activeAttrFairness.disparity_summary.approval_rate_gap)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                    <div className="text-[11px] text-slate-500">Appr Def Gap (n≥100)</div>
                    <div className="mt-1 font-mono font-semibold tabular-nums">
                      {pct(activeAttrFairness.disparity_summary.false_approval_rate_gap)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                    <div className="text-[11px] text-slate-500">Default TPR Gap</div>
                    <div className="mt-1 font-mono font-semibold tabular-nums">
                      {pct(activeAttrFairness.disparity_summary.default_recall_tpr_gap)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                    <div className="text-[11px] text-slate-500">Binary / Hard FPR Gap</div>
                    <div className="mt-1 font-mono font-semibold tabular-nums">
                      {pct(activeAttrFairness.disparity_summary.false_positive_rate_gap)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                    <div className="text-[11px] text-slate-500">Brier Gap</div>
                    <div className="mt-1 font-mono font-semibold tabular-nums">
                      {num(activeAttrFairness.disparity_summary.brier_gap)}
                    </div>
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
                    <div className="text-[11px] text-slate-500">Subgroup ECE Gap</div>
                    <div className="mt-1 font-mono font-semibold tabular-nums">
                      {num(activeAttrFairness.disparity_summary.ece_gap)}
                    </div>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
                        <th className="py-2 pr-3 font-medium">Subgroup ({fairnessAttr})</th>
                        <th className="py-2 px-2 font-medium text-right">n (Share)</th>
                        <th className="py-2 px-2 font-medium text-right">Obs Def (95% CI)</th>
                        <th className="py-2 px-2 font-medium text-right">Approval Rate</th>
                        <th className="py-2 px-2 font-medium text-right">Escalate</th>
                        <th className="py-2 px-2 font-medium text-right">Appr Def Rate</th>
                        <th className="py-2 px-2 font-medium text-right">TPR (Def)</th>
                        <th className="py-2 px-2 font-medium text-right">FPR (Good)</th>
                        <th className="py-2 pl-2 font-medium text-right">ECE / Bias</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 font-mono tabular-nums">
                      {activeAttrFairness.subgroups.map((sg) => (
                        <tr key={sg.subgroup}>
                          <td className="py-2 pr-3 font-sans text-slate-900 dark:text-slate-100">
                            <span>{sg.subgroup}</span>
                            {sg.low_sample_warning && (
                              <span className="ml-1.5 rounded-md bg-amber-100 dark:bg-amber-950/60 px-1.5 py-0.5 text-[10px] font-mono text-amber-800 dark:text-amber-300">
                                n&lt;100
                              </span>
                            )}
                            {sg.low_default_count_warning && (
                              <span className="ml-1 rounded-md bg-red-100 dark:bg-red-950/60 px-1.5 py-0.5 text-[10px] font-mono text-red-800 dark:text-red-300">
                                def&lt;30
                              </span>
                            )}
                          </td>
                          <td className="py-2 px-2 text-right">
                            {sg.n.toLocaleString()} ({pct(sg.share, 1)})
                          </td>
                          <td className="py-2 px-2 text-right">
                            <div>{pct(sg.observed_default_rate)}</div>
                            {sg.observed_default_rate_ci95 && (
                              <div className="text-[10px] text-slate-500">{ciBracket(sg.observed_default_rate_ci95, 2, true)}</div>
                            )}
                          </td>
                          <td className="py-2 px-2 text-right">
                            <div>{pct(sg.approval_rate)}</div>
                            {sg.approval_rate_ci95 && (
                              <div className="text-[10px] text-slate-500">{ciBracket(sg.approval_rate_ci95, 2, true)}</div>
                            )}
                          </td>
                          <td className="py-2 px-2 text-right">{pct(sg.escalation_rate)}</td>
                          <td className="py-2 px-2 text-right">{pct(sg.false_approval_rate)}</td>
                          <td className="py-2 px-2 text-right">{pct(sg.default_recall_tpr)}</td>
                          <td className="py-2 px-2 text-right">{pct(sg.false_positive_rate_default)}</td>
                          <td className="py-2 pl-2 text-right">
                            <div>{num(sg.ece)}</div>
                            {sg.calibration_bias_pred_minus_obs !== undefined && (
                              <div className="text-[10px] text-slate-500">{signedNum(sg.calibration_bias_pred_minus_obs)}</div>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <ul className="space-y-1 text-[11px] text-slate-500 dark:text-slate-400 list-disc pl-4">
                  {activeFairnessAudit.limitations.map((lim, i) => (
                    <li key={i}>{lim}</li>
                  ))}
                </ul>
              </>
            )}
          </section>

          {/* Metric Definitions & Exact Denominators */}
          {report.metric_definitions && (
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5 space-y-3">
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Metric Definitions &amp; Exact Mathematical Denominators
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                {Object.entries(report.metric_definitions).map(([key, def]) => (
                  <div key={key} className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                    <div className="font-semibold text-slate-900 dark:text-slate-100">{def.name}</div>
                    <div className="font-mono text-[11px] text-teal-700 dark:text-teal-400">{def.formula}</div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-400">
                      <strong>Denominator:</strong> {def.denominator} • <strong>Scope:</strong> {def.scope}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Reproducibility Provenance & Isolation Proof */}
          <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5 space-y-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <h2 className="font-display text-sm font-semibold text-slate-900 dark:text-slate-100">
                Reproducibility & Engine Isolation Manifest
              </h2>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs font-mono">
              {(['train', 'calibration', 'test'] as const).map((splitName) => {
                const s = report.reproducibility.split_summary.splits[splitName];
                const confRows = report.reproducibility.split_summary.conflicting_target_19_feature_groups?.by_split_rows?.[splitName];
                return (
                  <div key={splitName} className="rounded-lg border border-slate-200 dark:border-slate-800 p-3 space-y-1">
                    <div className="font-sans font-semibold capitalize text-slate-800 dark:text-slate-200">
                      {splitName} Split ({pct(s.share, 1)})
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                      Rows: {s.rows.toLocaleString()} | Profiles: {s.unique_profiles.toLocaleString()}
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                      Defaults: {s.defaults.toLocaleString()} ({pct(s.default_rate)})
                      {confRows !== undefined ? ` | Conflicting rows: ${confRows}` : ''}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="rounded-lg bg-slate-50 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-800 p-3.5 text-[11px] font-mono text-slate-600 dark:text-slate-400 space-y-1">
              <div>
                seed: {report.reproducibility.seed} | bootstrap_resamples: {report.reproducibility.bootstrap_resamples ?? 1000} | gbdt_n_trees:{' '}
                {String((report.reproducibility.frozen_model_configs?.gbdt_baseline as Record<string, unknown> | undefined)?.n_trees ?? 28)}
              </div>
              <div>
                split_method: {report.reproducibility.split_summary.method}
                {report.reproducibility.split_summary.conflicting_target_19_feature_groups && (
                  <span>
                    {' '}| conflicting_19_feat_profiles: {report.reproducibility.split_summary.conflicting_target_19_feature_groups.total_groups} groups (
                    {report.reproducibility.split_summary.conflicting_target_19_feature_groups.total_rows} rows kept atomic)
                  </span>
                )}
              </div>
              <div>
                cross_split_overlap: train∩cal={report.reproducibility.split_summary.cross_split_profile_overlap.train_cal}, train∩test=
                {report.reproducibility.split_summary.cross_split_profile_overlap.train_test}, cal∩test=
                {report.reproducibility.split_summary.cross_split_profile_overlap.cal_test}
              </div>
              <div>
                engine_isolation: TrustChainEngine modified={String(report.reproducibility.isolation_verified.trustchain_engine_modified)},
                core_weights_altered={String(report.reproducibility.isolation_verified.core_weights_or_policies_altered)},
                audit_chain_touched={String(report.reproducibility.isolation_verified.audit_chain_touched)}
              </div>
            </div>
          </section>
        </>
      )}
    </div>
  );
};
