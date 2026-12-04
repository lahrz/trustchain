import React, { useMemo, useState } from 'react';
import { Play, Search, ShieldAlert, ShieldCheck, TrendingUp, X } from 'lucide-react';
import { api } from '../api/client';
import type { CaseBundle, SimulationResult } from '../types/trustchain';
import { TraceInspector } from './TraceInspector';

interface SimulationViewProps {
  result: SimulationResult | null;
  onResult: (res: SimulationResult) => void;
}

export const SimulationView: React.FC<SimulationViewProps> = ({ result, onResult }) => {
  const [n, setN] = useState(800);
  const [seed, setSeed] = useState(7);
  const [batch, setBatch] = useState(25);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [caseFilter, setCaseFilter] = useState<'ALL' | 'ERROR' | 'APPROVE' | 'DENY' | 'ESCALATE'>('ALL');
  const [searchText, setSearchText] = useState('');
  const [selectedSimCase, setSelectedSimCase] = useState<CaseBundle | null>(null);
  const [loadingCase, setLoadingCase] = useState(false);
  const [simCaseError, setSimCaseError] = useState<string | null>(null);

  const executeSimulation = async () => {
    setRunning(true);
    setError(null);
    try {
      const res = await api.simulate(n, seed, batch);
      onResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Simulation failed');
    } finally {
      setRunning(false);
    }
  };

  const handleRun = async (e: React.FormEvent) => {
    e.preventDefault();
    await executeSimulation();
  };

  const inspectSimCase = async (caseId: string) => {
    setLoadingCase(true);
    setSimCaseError(null);
    try {
      const bundle = await api.getSimCase(caseId);
      setSelectedSimCase(bundle);
    } catch (err) {
      setSimCaseError(err instanceof Error ? err.message : 'Failed to load simulated case');
    } finally {
      setLoadingCase(false);
    }
  };

  const filteredCases = useMemo(() => {
    if (!result) return [];
    return result.cases
      .filter((c) => {
        if (caseFilter === 'ERROR') return c.decision_error;
        if (caseFilter !== 'ALL') return c.action === caseFilter;
        return true;
      })
      .filter((c) => {
        if (!searchText.trim()) return true;
        const q = searchText.trim().toLowerCase();
        return (
          c.case_id.toLowerCase().includes(q) ||
          (c.classification || '').toLowerCase().includes(q) ||
          (c.primary_cause || '').toLowerCase().includes(q)
        );
      })
      .slice(0, 80);
  }, [result, caseFilter, searchText]);

  const diagramPoints = result?.last_quarter.reliability_diagram || [];
  const diagnostics = result?.diagnostics;
  const batchProgression = result?.batch_progression || [];
  const maxLogLoss = useMemo(() => {
    if (batchProgression.length === 0) return 0.7;
    return Math.max(
      0.5,
      ...batchProgression.map((b) => Math.max(b.cum_log_loss ?? 0, b.cum_brier ?? 0))
    );
  }, [batchProgression]);

  return (
    <div className="space-y-6">
      {/* Simulation Runner Bar */}
      <form
        onSubmit={handleRun}
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-wrap items-end justify-between gap-4"
      >
        <div className="space-y-1">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            TrustChain AI - Outcome Learning Simulation
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Delayed feedback simulation: decisions are made in batches; outcomes arrive after each batch to update source reliability, weights, and calibration.
          </p>
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor="sim-n" className="block text-[11px] font-mono text-slate-500 dark:text-slate-400 mb-1">
              --n (loans)
            </label>
            <input
              id="sim-n"
              type="number"
              min={40}
              max={3000}
              value={n}
              onChange={(e) => setN(Number(e.target.value))}
              className="w-24 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label htmlFor="sim-seed" className="block text-[11px] font-mono text-slate-500 dark:text-slate-400 mb-1">
              --seed
            </label>
            <input
              id="sim-seed"
              type="number"
              value={seed}
              onChange={(e) => setSeed(Number(e.target.value))}
              className="w-20 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
            />
          </div>
          <div>
            <label htmlFor="sim-batch" className="block text-[11px] font-mono text-slate-500 dark:text-slate-400 mb-1">
              batch
            </label>
            <input
              id="sim-batch"
              type="number"
              min={1}
              max={200}
              value={batch}
              onChange={(e) => setBatch(Number(e.target.value))}
              className="w-20 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs font-mono tabular-nums text-slate-900 dark:text-slate-100"
            />
          </div>
          <button
            type="submit"
            disabled={running}
            className="inline-flex items-center gap-2 rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 px-4 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{running ? 'Simulating...' : 'Run Simulation'}</span>
          </button>
        </div>
      </form>

      {error && (
        <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-3.5 text-xs text-red-700 dark:text-red-300 flex flex-wrap items-center justify-between gap-2">
          <span>{error}</span>
          <button
            type="button"
            disabled={running}
            onClick={() => void executeSimulation()}
            className="rounded-md border border-red-300 dark:border-red-800 bg-white dark:bg-slate-900 px-3 py-1 font-medium hover:bg-red-100 dark:hover:bg-red-900/40 cursor-pointer disabled:opacity-50"
          >
            Retry Simulation
          </button>
        </div>
      )}

      {!result ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900/60 p-10 text-center space-y-2">
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Ready to Simulate Outcome Learning
          </h3>
          <p className="text-sm text-slate-600 dark:text-slate-400 max-w-lg mx-auto">
            Click <strong>Run Simulation</strong> to execute <span className="font-mono">run_simulation(n={n}, seed={seed}, batch={batch})</span> directly in Python and observe calibration, source reliability discovery, and model weight convergence.
          </p>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Summary line */}
          <div className="text-xs text-slate-600 dark:text-slate-300 font-mono tabular-nums">
            Simulated {result.n} loans (seed {result.seed}, batch {result.batch}
            {result.duration_ms !== undefined ? `, ${result.duration_ms}ms` : ''}).
            {diagnostics?.policy_override_count !== undefined
              ? ` · Policy overrides: ${diagnostics.policy_override_count} (${((diagnostics.policy_override_rate || 0) * 100).toFixed(1)}%)`
              : ''}
          </div>

          {/* Metrics Comparison + Reliability Diagram */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 pb-3 border-b border-slate-200 dark:border-slate-800">
                Performance &amp; Calibration: First 25% vs Last 25%
              </h3>
              <div className="overflow-x-auto mt-2">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-mono">
                      <th className="py-2 pr-3 font-medium">metric</th>
                      <th className="py-2 px-3 font-medium text-right">first 25%</th>
                      <th className="py-2 px-3 font-medium text-right">last 25%</th>
                      <th className="py-2 pl-3 font-medium text-right">overall</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono tabular-nums">
                    {(
                      [
                        ['brier', 'Brier score (lower)'],
                        ['log_loss', 'Log loss (lower)'],
                        ['ECE', 'Calib. error ECE (lower)'],
                        ['accuracy', 'Accuracy'],
                        ['approve_default_rate', 'Default rate | APPROVE'],
                        ['escalation_rate', 'Escalation rate'],
                      ] as const
                    ).map(([key, label]) => (
                      <tr key={key}>
                        <td className="py-2.5 pr-3 font-sans text-slate-800 dark:text-slate-200">{label}</td>
                        <td className="py-2.5 px-3 text-right text-slate-600 dark:text-slate-400">
                          {result.first_quarter[key] ?? '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-semibold text-teal-700 dark:text-teal-400">
                          {result.last_quarter[key] ?? '—'}
                        </td>
                        <td className="py-2.5 pl-3 text-right text-slate-700 dark:text-slate-300">
                          {result.overall[key] ?? '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Reliability Diagram SVG */}
            <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between">
              <div className="flex items-baseline justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Calibration (last 25%)
                </h3>
                <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  calibrator a={result.final.cal_a.toFixed(2)} b={result.final.cal_b.toFixed(2)}
                </span>
              </div>

              <div className="my-3">
                <svg viewBox="0 0 320 200" className="w-full h-44" role="img" aria-label="Calibration reliability diagram">
                  {/* Grid & Axes */}
                  {[0.25, 0.5, 0.75].map((g) => {
                    const x = 36 + g * 260;
                    const y = 172 - g * 148;
                    return (
                      <g key={g}>
                        <line x1={36} y1={y} x2={296} y2={y} className="stroke-slate-200 dark:stroke-slate-800" strokeWidth={1} />
                        <line x1={x} y1={24} x2={x} y2={172} className="stroke-slate-200 dark:stroke-slate-800" strokeWidth={1} />
                      </g>
                    );
                  })}
                  <rect x={36} y={24} width={260} height={148} fill="none" className="stroke-slate-300 dark:stroke-slate-700" strokeWidth={1} />
                  {/* Perfect diagonal */}
                  <line x1={36} y1={172} x2={296} y2={24} className="stroke-slate-400 dark:stroke-slate-600" strokeDasharray="4 4" strokeWidth={1.2} />
                  {/* Calibration polyline */}
                  {diagramPoints.length > 1 && (
                    <polyline
                      fill="none"
                      stroke="#0D9488"
                      strokeWidth={2.2}
                      points={diagramPoints
                        .map((pt) => `${36 + pt.mean_pred * 260},${172 - pt.observed * 148}`)
                        .join(' ')}
                    />
                  )}
                  {diagramPoints.map((pt) => {
                    const cx = 36 + pt.mean_pred * 260;
                    const cy = 172 - pt.observed * 148;
                    return (
                      <g key={pt.bin}>
                        <circle cx={cx} cy={cy} r={4} className="fill-teal-600 dark:fill-teal-400" />
                        <title>{`pred ${pt.bin}: n=${pt.n}, mean_pred=${pt.mean_pred}, observed=${pt.observed}`}</title>
                      </g>
                    );
                  })}
                  <text x={166} y={193} textAnchor="middle" className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono">
                    mean_pred
                  </text>
                  <text x={14} y={98} textAnchor="middle" transform="rotate(-90 14 98)" className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono">
                    observed
                  </text>
                </svg>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800">
                {diagramPoints.slice(0, 5).map((pt) => (
                  <div key={pt.bin}>
                    <div>{pt.bin}</div>
                    <div className="text-slate-900 dark:text-slate-200">{pt.mean_pred.toFixed(2)}/{pt.observed.toFixed(2)}</div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Source Reliability & Model Weights */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 pb-3 border-b border-slate-200 dark:border-slate-800">
                Source reliability: prior → learned
              </h3>
              <div className="space-y-3.5">
                {Object.entries(result.final.source_reliability).map(([src, fin]) => {
                  const pri = result.prior.source_reliability[src] ?? 0.5;
                  const delta = fin - pri;
                  return (
                    <div key={src} className="space-y-1 text-xs">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">{src}</span>
                        <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {pri.toFixed(3)} →{' '}
                          <strong className={delta >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}>
                            {fin.toFixed(3)}
                          </strong>
                        </span>
                      </div>
                      <div className="relative h-2.5 rounded bg-slate-100 dark:bg-slate-800 overflow-hidden">
                        <div
                          style={{ width: `${pri * 100}%` }}
                          className="absolute inset-y-0 left-0 bg-slate-300 dark:bg-slate-600/60"
                        />
                        <div
                          style={{ width: `${fin * 100}%` }}
                          className="absolute inset-y-0 left-0 bg-teal-600/80 dark:bg-teal-400/80 transition-[width] duration-300"
                        />
                      </div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">
                        ({result.true_source_quality[src] || '?'})
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 pb-3 border-b border-slate-200 dark:border-slate-800">
                Model weights: prior → learned (ground truth in brackets)
              </h3>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-mono">
                      <th className="py-2 pr-3 font-medium">feature</th>
                      <th className="py-2 px-3 font-medium text-right">prior</th>
                      <th className="py-2 px-3 font-medium text-right">learned</th>
                      <th className="py-2 pl-3 font-medium text-right">[ground truth]</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono tabular-nums">
                    {Object.keys(result.prior.weights).map((k) => (
                      <tr key={k}>
                        <td className="py-2 pr-3 text-slate-900 dark:text-slate-100">{k}</td>
                        <td className="py-2 px-3 text-right text-slate-500 dark:text-slate-400">
                          {result.prior.weights[k].toFixed(2)}
                        </td>
                        <td className="py-2 px-3 text-right font-semibold text-teal-700 dark:text-teal-400">
                          {result.final.weights[k].toFixed(2)}
                        </td>
                        <td className="py-2 pl-3 text-right text-slate-700 dark:text-slate-300">
                          [{result.true_weights[k].toFixed(2)}]
                        </td>
                      </tr>
                    ))}
                    <tr>
                      <td className="py-2 pr-3 text-slate-900 dark:text-slate-100">bias</td>
                      <td className="py-2 px-3 text-right text-slate-500 dark:text-slate-400">
                        {result.prior.bias.toFixed(2)}
                      </td>
                      <td className="py-2 px-3 text-right font-semibold text-teal-700 dark:text-teal-400">
                        {result.final.bias.toFixed(2)}
                      </td>
                      <td className="py-2 pl-3 text-right text-slate-700 dark:text-slate-300">
                        [{result.true_bias.toFixed(2)}]
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          {/* Batch-by-Batch Learning Progression */}
          {batchProgression.length > 0 && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                <div className="flex items-center gap-2">
                  <TrendingUp className="w-4 h-4 text-teal-700 dark:text-teal-400" />
                  <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Batch-by-Batch Learning Progression ({batchProgression.length} batches · batch={result.batch})
                  </h3>
                </div>
                <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  Model v{result.prior.version} → v{result.final.version} · cumulative Brier:{' '}
                  {batchProgression[0]?.cum_brier ?? '—'} →{' '}
                  {batchProgression[batchProgression.length - 1]?.cum_brier ?? '—'}
                </span>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                {/* Cumulative Error Trajectory Chart */}
                <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/30 p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      Cumulative Brier &amp; Log-Loss Across Batches
                    </span>
                    <div className="flex items-center gap-3 text-[11px] font-mono">
                      <span className="text-teal-700 dark:text-teal-400">● cum_brier</span>
                      <span className="text-blue-700 dark:text-blue-400">● cum_log_loss</span>
                    </div>
                  </div>
                  <svg viewBox="0 0 360 150" className="w-full h-36" role="img" aria-label="Batch cumulative error progression">
                    {[0.25, 0.5, 0.75].map((g) => (
                      <line
                        key={g}
                        x1={32}
                        y1={126 - g * 106}
                        x2={346}
                        y2={126 - g * 106}
                        className="stroke-slate-200 dark:stroke-slate-800"
                        strokeWidth={1}
                      />
                    ))}
                    <rect x={32} y={20} width={314} height={106} fill="none" className="stroke-slate-300 dark:stroke-slate-700" strokeWidth={1} />
                    {batchProgression.length > 1 && (
                      <>
                        <polyline
                          fill="none"
                          stroke="#2563EB"
                          strokeWidth={2}
                          points={batchProgression
                            .map((pt, idx) => {
                              const x = 32 + (idx / Math.max(1, batchProgression.length - 1)) * 314;
                              const y = 126 - Math.min(1, (pt.cum_log_loss ?? 0) / maxLogLoss) * 106;
                              return `${x.toFixed(1)},${y.toFixed(1)}`;
                            })
                            .join(' ')}
                        />
                        <polyline
                          fill="none"
                          stroke="#0D9488"
                          strokeWidth={2.2}
                          points={batchProgression
                            .map((pt, idx) => {
                              const x = 32 + (idx / Math.max(1, batchProgression.length - 1)) * 314;
                              const y = 126 - Math.min(1, (pt.cum_brier ?? 0) / maxLogLoss) * 106;
                              return `${x.toFixed(1)},${y.toFixed(1)}`;
                            })
                            .join(' ')}
                        />
                      </>
                    )}
                    <text x={4} y={26} className="fill-slate-500 dark:fill-slate-400 text-[9px] font-mono">
                      {maxLogLoss.toFixed(2)}
                    </text>
                    <text x={4} y={128} className="fill-slate-500 dark:fill-slate-400 text-[9px] font-mono">
                      0.00
                    </text>
                    <text x={32} y={142} className="fill-slate-500 dark:fill-slate-400 text-[9px] font-mono">
                      Batch 1
                    </text>
                    <text x={346} y={142} textAnchor="end" className="fill-slate-500 dark:fill-slate-400 text-[9px] font-mono">
                      Batch {batchProgression.length} ({result.n} loans)
                    </text>
                  </svg>
                </div>

                {/* Source Reliability Discovery Trajectory Chart */}
                <div className="rounded-lg border border-slate-200/80 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/30 p-4 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-800 dark:text-slate-200">
                      Source Reliability Separation Over Time
                    </span>
                    <div className="flex flex-wrap items-center gap-2.5 text-[10px] font-mono">
                      <span className="text-emerald-700 dark:text-emerald-400">● bureau</span>
                      <span className="text-blue-700 dark:text-blue-400">● bank</span>
                      <span className="text-amber-700 dark:text-amber-400">● 3p_scorer</span>
                      <span className="text-red-700 dark:text-red-400">● self_report</span>
                    </div>
                  </div>
                  <svg viewBox="0 0 360 150" className="w-full h-36" role="img" aria-label="Source reliability trajectory across batches">
                    {[0.25, 0.5, 0.75].map((g) => (
                      <line
                        key={g}
                        x1={32}
                        y1={126 - g * 106}
                        x2={346}
                        y2={126 - g * 106}
                        className="stroke-slate-200 dark:stroke-slate-800"
                        strokeWidth={1}
                      />
                    ))}
                    <rect x={32} y={20} width={314} height={106} fill="none" className="stroke-slate-300 dark:stroke-slate-700" strokeWidth={1} />
                    {batchProgression.length > 1 &&
                      (
                        [
                          ['credit_bureau', '#059669'],
                          ['bank_statements', '#2563EB'],
                          ['third_party_scorer', '#D97706'],
                          ['applicant_self_report', '#DC2626'],
                        ] as const
                      ).map(([srcKey, stroke]) => (
                        <polyline
                          key={srcKey}
                          fill="none"
                          stroke={stroke}
                          strokeWidth={2}
                          points={batchProgression
                            .map((pt, idx) => {
                              const x = 32 + (idx / Math.max(1, batchProgression.length - 1)) * 314;
                              const val = pt.source_reliability[srcKey] ?? 0.5;
                              const y = 126 - Math.max(0, Math.min(1, val)) * 106;
                              return `${x.toFixed(1)},${y.toFixed(1)}`;
                            })
                            .join(' ')}
                        />
                      ))}
                    <text x={4} y={26} className="fill-slate-500 dark:fill-slate-400 text-[9px] font-mono">
                      1.00
                    </text>
                    <text x={4} y={76} className="fill-slate-500 dark:fill-slate-400 text-[9px] font-mono">
                      0.50
                    </text>
                    <text x={4} y={128} className="fill-slate-500 dark:fill-slate-400 text-[9px] font-mono">
                      0.00
                    </text>
                    <text x={32} y={142} className="fill-slate-500 dark:fill-slate-400 text-[9px] font-mono">
                      Batch 1
                    </text>
                    <text x={346} y={142} textAnchor="end" className="fill-slate-500 dark:fill-slate-400 text-[9px] font-mono">
                      Batch {batchProgression.length}
                    </text>
                  </svg>
                </div>
              </div>

              <div className="overflow-x-auto max-h-64">
                <table className="w-full text-xs text-left border-collapse font-mono tabular-nums">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                      <th className="py-2 pr-3 font-medium">batch</th>
                      <th className="py-2 px-2 font-medium">cases</th>
                      <th className="py-2 px-2 font-medium text-right">model</th>
                      <th className="py-2 px-2 font-medium text-right">batch_brier</th>
                      <th className="py-2 px-2 font-medium text-right">cum_brier</th>
                      <th className="py-2 px-2 font-medium text-right">cum_logloss</th>
                      <th className="py-2 px-2 font-medium text-right">cum_acc</th>
                      <th className="py-2 px-2 font-medium text-right">cal (a,b)</th>
                      <th className="py-2 px-2 font-medium text-right">bureau</th>
                      <th className="py-2 pl-2 font-medium text-right">self_report</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {batchProgression.map((bp) => (
                      <tr key={bp.batch_index}>
                        <td className="py-1.5 pr-3 font-semibold text-slate-900 dark:text-slate-100">
                          #{bp.batch_index}
                        </td>
                        <td className="py-1.5 px-2 text-slate-600 dark:text-slate-400">{bp.cases_range}</td>
                        <td className="py-1.5 px-2 text-right text-slate-700 dark:text-slate-300">
                          v{bp.model_version}
                        </td>
                        <td className="py-1.5 px-2 text-right text-slate-600 dark:text-slate-400">
                          {bp.batch_brier ?? '—'}
                        </td>
                        <td className="py-1.5 px-2 text-right font-semibold text-teal-700 dark:text-teal-400">
                          {bp.cum_brier ?? '—'}
                        </td>
                        <td className="py-1.5 px-2 text-right text-slate-700 dark:text-slate-300">
                          {bp.cum_log_loss ?? '—'}
                        </td>
                        <td className="py-1.5 px-2 text-right text-slate-700 dark:text-slate-300">
                          {bp.cum_accuracy !== null && bp.cum_accuracy !== undefined
                            ? `${(bp.cum_accuracy * 100).toFixed(1)}%`
                            : '—'}
                        </td>
                        <td className="py-1.5 px-2 text-right text-slate-600 dark:text-slate-400">
                          {bp.cal_a.toFixed(2)}, {bp.cal_b.toFixed(2)}
                        </td>
                        <td className="py-1.5 px-2 text-right text-emerald-700 dark:text-emerald-400">
                          {(bp.source_reliability.credit_bureau ?? 0).toFixed(3)}
                        </td>
                        <td className="py-1.5 pl-2 text-right text-amber-700 dark:text-amber-400">
                          {(bp.source_reliability.applicant_self_report ?? 0).toFixed(3)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Attribution Summary & Audit Chain Integrity */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 pb-3 border-b border-slate-200 dark:border-slate-800">
                Error attribution over {result.attribution_summary.n} wrong/surprising cases
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                <div>
                  <div className="font-medium text-slate-600 dark:text-slate-400 mb-2">primary causes</div>
                  <ul className="space-y-1 font-mono tabular-nums">
                    {Object.entries(result.attribution_summary.primary_causes).map(([k, count]) => (
                      <li key={k} className="flex justify-between gap-2 text-slate-800 dark:text-slate-200">
                        <span className="truncate">{k}</span>
                        <span className="font-semibold">{count}</span>
                      </li>
                    ))}
                  </ul>
                </div>
                <div>
                  <div className="font-medium text-slate-600 dark:text-slate-400 mb-2">blamed sources</div>
                  <ul className="space-y-1 font-mono tabular-nums">
                    {Object.entries(result.attribution_summary.blamed_sources).map(([k, count]) => (
                      <li key={k} className="flex justify-between gap-2 text-slate-800 dark:text-slate-200">
                        <span className="truncate">{k}</span>
                        <span className="font-semibold">{count}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 pb-3 border-b border-slate-200 dark:border-slate-800">
                Audit log &amp; tamper verification
              </h3>
              <div className="space-y-2.5 text-xs font-mono">
                <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400">
                  <ShieldCheck className="w-4 h-4 shrink-0" />
                  <span>
                    Audit log: {result.audit_log_count} chained entries, verify={String(result.log_verify.ok)} ({result.log_verify.message})
                  </span>
                </div>
                <div className="flex items-center gap-2 text-amber-700 dark:text-amber-400">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>
                    Tamper test (edit one entry): verify={String(result.tamper_test.ok)} at seq {result.tamper_test.first_bad_seq} ({result.tamper_test.message})
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Confusion Matrix & Operational Safety Rates */}
          {diagnostics?.confusion_matrix && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Confusion Matrix &amp; Automated Policy Rates
                </h3>
                <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  FPR={diagnostics.confusion_matrix.false_positive_rate !== null ? (diagnostics.confusion_matrix.false_positive_rate * 100).toFixed(2) + '%' : '—'} ·{' '}
                  FNR={diagnostics.confusion_matrix.false_negative_rate !== null ? (diagnostics.confusion_matrix.false_negative_rate * 100).toFixed(2) + '%' : '—'} ·{' '}
                  overrides={diagnostics.policy_override_count ?? 0} ({((diagnostics.policy_override_rate || 0) * 100).toFixed(1)}%)
                </span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left border-collapse font-mono tabular-nums">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                      <th className="py-2 pr-3 font-medium">actual outcome \ decision</th>
                      <th className="py-2 px-3 font-medium text-right text-emerald-700 dark:text-emerald-400">APPROVE</th>
                      <th className="py-2 px-3 font-medium text-right text-red-700 dark:text-red-400">DENY</th>
                      <th className="py-2 px-3 font-medium text-right text-amber-700 dark:text-amber-400">ESCALATE (human review)</th>
                      <th className="py-2 pl-3 font-medium text-right">total</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    <tr>
                      <td className="py-2.5 pr-3 font-semibold text-slate-900 dark:text-slate-100">GOOD (repaid)</td>
                      <td className="py-2.5 px-3 text-right font-semibold text-emerald-700 dark:text-emerald-400">
                        TP = {diagnostics.confusion_matrix.tp_approve_good}
                      </td>
                      <td className="py-2.5 px-3 text-right text-amber-700 dark:text-amber-400">
                        FN = {diagnostics.confusion_matrix.fn_deny_good}
                      </td>
                      <td className="py-2.5 px-3 text-right text-slate-600 dark:text-slate-300">
                        {diagnostics.confusion_matrix.escalated_good}
                      </td>
                      <td className="py-2.5 pl-3 text-right font-semibold">{diagnostics.confusion_matrix.total_goods}</td>
                    </tr>
                    <tr>
                      <td className="py-2.5 pr-3 font-semibold text-slate-900 dark:text-slate-100">DEFAULT</td>
                      <td className="py-2.5 px-3 text-right text-red-700 dark:text-red-400">
                        FP = {diagnostics.confusion_matrix.fp_approve_default}
                      </td>
                      <td className="py-2.5 px-3 text-right font-semibold text-emerald-700 dark:text-emerald-400">
                        TN = {diagnostics.confusion_matrix.tn_deny_default}
                      </td>
                      <td className="py-2.5 px-3 text-right text-slate-600 dark:text-slate-300">
                        {diagnostics.confusion_matrix.escalated_default}
                      </td>
                      <td className="py-2.5 pl-3 text-right font-semibold">{diagnostics.confusion_matrix.total_defaults}</td>
                    </tr>
                  </tbody>
                </table>
              </div>

              {diagnostics.synthetic_limitations && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-2 border-t border-slate-100 dark:border-slate-800 leading-relaxed">
                  <strong>Scope Notice:</strong> {diagnostics.synthetic_limitations}
                </p>
              )}
            </div>
          )}

          {/* Empirical Escalation & Threshold Sensitivity Diagnostics */}
          {diagnostics && (
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  Escalation Drivers &amp; Threshold Sensitivity Analysis
                </h3>
                <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  oracle_bayes_ceiling={diagnostics.oracle_bayes_ceiling} · model_p05_acc={diagnostics.model_p05_accuracy} · mean_true_p={diagnostics.mean_true_p_good}
                </span>
              </div>

              <ul className="space-y-1.5 text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                {diagnostics.findings.map((line, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="font-mono text-teal-700 dark:text-teal-400 shrink-0">[{i + 1}]</span>
                    <span>{line}</span>
                  </li>
                ))}
              </ul>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5 text-xs">
                <div className="space-y-2">
                  <div className="font-medium text-slate-600 dark:text-slate-400">
                    Policy-gate escalations ({Object.values(diagnostics.policy_gate_escalations).reduce((a, b) => a + b, 0)})
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono tabular-nums">
                    {Object.entries(diagnostics.policy_gate_escalations).map(([gate, count]) => (
                      <div key={gate} className="py-1.5 flex justify-between text-slate-800 dark:text-slate-200">
                        <span>{gate}</span>
                        <span className="font-semibold">{count}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <div className="font-medium text-slate-600 dark:text-slate-400">
                    Model decision breakdown (non-gated)
                  </div>
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono tabular-nums">
                    {Object.entries(diagnostics.model_decision_breakdown).map(([reason, count]) => (
                      <div key={reason} className="py-1.5 flex justify-between gap-3 text-slate-800 dark:text-slate-200">
                        <span className="truncate">{reason}</span>
                        <span className="font-semibold shrink-0">{count}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Counterfactual Threshold &amp; Policy Trade-offs (evaluated across all {result.n} traces)
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-mono">
                        <th className="py-2 pr-3 font-medium">regime</th>
                        <th className="py-2 px-2 font-medium text-right">approve_thr / p_lo</th>
                        <th className="py-2 px-2 font-medium text-right">approvals</th>
                        <th className="py-2 px-2 font-medium text-right">default | APPROVE</th>
                        <th className="py-2 px-2 font-medium text-right">false deny rate</th>
                        <th className="py-2 pl-2 font-medium text-right">escalation rate</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono tabular-nums">
                      {diagnostics.counterfactual_threshold_tradeoffs.map((row) => (
                        <tr key={row.regime}>
                          <td className="py-2 pr-3 font-sans text-slate-800 dark:text-slate-200">{row.regime}</td>
                          <td className="py-2 px-2 text-right text-slate-600 dark:text-slate-400">
                            {row.approve_thr.toFixed(2)} / {row.p_lo_floor.toFixed(2)}
                          </td>
                          <td className="py-2 px-2 text-right font-semibold text-slate-900 dark:text-slate-100">
                            {row.approvals} ({(row.approval_rate * 100).toFixed(1)}%)
                          </td>
                          <td className="py-2 px-2 text-right text-amber-700 dark:text-amber-400">
                            {row.approve_default_rate !== null ? row.approve_default_rate.toFixed(4) : '—'}
                          </td>
                          <td className="py-2 px-2 text-right text-slate-600 dark:text-slate-400">
                            {row.false_deny_rate !== null ? row.false_deny_rate.toFixed(4) : '—'}
                          </td>
                          <td className="py-2 pl-2 text-right text-slate-700 dark:text-slate-300">
                            {(row.escalation_rate * 100).toFixed(1)}%
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          )}

          {/* Simulated Cases Explorer */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Simulated Cases Explorer (click any case to inspect full trace)
              </h3>
              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={searchText}
                    onChange={(e) => setSearchText(e.target.value)}
                    placeholder="Filter case ID or cause..."
                    className="rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 pl-8 pr-3 py-1.5 text-xs text-slate-900 dark:text-slate-100"
                  />
                </div>
                <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                  {(['ALL', 'ERROR', 'APPROVE', 'DENY', 'ESCALATE'] as const).map((f) => (
                    <button
                      key={f}
                      type="button"
                      onClick={() => setCaseFilter(f)}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        caseFilter === f
                          ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {f}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="overflow-x-auto max-h-80">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-mono">
                    <th className="py-2 pr-3 font-medium">case_id</th>
                    <th className="py-2 px-3 font-medium">action</th>
                    <th className="py-2 px-3 font-medium text-right">p_good</th>
                    <th className="py-2 px-3 font-medium">outcome</th>
                    <th className="py-2 px-3 font-medium">classification</th>
                    <th className="py-2 px-3 font-medium text-right">brier</th>
                    <th className="py-2 pl-3 font-medium">primary_cause</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono tabular-nums">
                  {filteredCases.map((c) => (
                    <tr
                      key={c.case_id}
                      onClick={() => inspectSimCase(c.case_id)}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer transition-colors"
                    >
                      <td className="py-2 pr-3 font-semibold text-teal-700 dark:text-teal-400">{c.case_id}</td>
                      <td className="py-2 px-3 text-slate-900 dark:text-slate-100">{c.action}</td>
                      <td className="py-2 px-3 text-right text-slate-700 dark:text-slate-300">{c.p_good.toFixed(3)}</td>
                      <td className="py-2 px-3 text-slate-700 dark:text-slate-300">{c.actual_outcome}</td>
                      <td className="py-2 px-3 text-slate-700 dark:text-slate-300">{c.classification}</td>
                      <td className="py-2 px-3 text-right text-slate-700 dark:text-slate-300">{c.brier?.toFixed(4)}</td>
                      <td className="py-2 pl-3 text-slate-600 dark:text-slate-400">{c.primary_cause || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {simCaseError && (
        <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-3.5 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-2">
          <span>{simCaseError}</span>
          <button
            type="button"
            onClick={() => setSimCaseError(null)}
            className="rounded-md border border-red-300 dark:border-red-800 px-2.5 py-1 font-medium cursor-pointer"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Modal for inspecting a simulated case */}
      {(selectedSimCase || loadingCase) && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4"
          onClick={() => setSelectedSimCase(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-5xl max-h-[88vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#090D16] p-5 space-y-4"
          >
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Simulated Case Audit Inspection
              </div>
              <button
                type="button"
                onClick={() => setSelectedSimCase(null)}
                className="rounded-lg p-1.5 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {loadingCase || !selectedSimCase ? (
              <div className="py-12 text-center text-xs text-slate-500">Loading simulated case...</div>
            ) : (
              <TraceInspector
                key={selectedSimCase.trace.trace_id}
                bundle={selectedSimCase}
                engineVersion={result?.final.version}
                readOnlyOutcome
                graphSource="sim"
              />
            )}
          </div>
        </div>
      )}
    </div>
  );
};
