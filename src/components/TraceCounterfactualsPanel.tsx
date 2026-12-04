import React, { useCallback, useEffect, useState } from 'react';
import { Activity, GitCompare, Play, RotateCcw, ShieldAlert } from 'lucide-react';
import { api } from '../api/client';
import type { CounterfactualResult, RobustnessResult, Trace } from '../types/trustchain';

interface TraceCounterfactualsPanelProps {
  trace: Trace;
}

export const TraceCounterfactualsPanel: React.FC<TraceCounterfactualsPanelProps> = ({ trace }) => {
  const [cfData, setCfData] = useState<CounterfactualResult | null>(null);
  const [robData, setRobData] = useState<RobustnessResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [runningCustom, setRunningCustom] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const uniqueSources = Array.from(new Set(trace.inputs.observations.map((o) => o.source)));
  const [omittedSources, setOmittedSources] = useState<string[]>([]);
  const [creditOverride, setCreditOverride] = useState<string>('');
  const [incomeOverride, setIncomeOverride] = useState<string>('');
  const [debtOverride, setDebtOverride] = useState<string>('');
  const [sanctionsOverride, setSanctionsOverride] = useState<'unchanged' | 'false' | 'true'>('unchanged');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    setOmittedSources([]);
    setCreditOverride('');
    setIncomeOverride('');
    setDebtOverride('');
    setSanctionsOverride('unchanged');
    try {
      const [cf, rob] = await Promise.all([api.getCounterfactuals(trace.case_id), api.getRobustness(trace.case_id)]);
      setCfData(cf);
      setRobData(rob);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to compute counterfactuals/robustness');
    } finally {
      setLoading(false);
    }
  }, [trace.case_id]);

  useEffect(() => {
    void loadData();
  }, [loadData, trace.trace_id]);

  const toggleSourceOmit = (src: string) => {
    setOmittedSources((prev) => (prev.includes(src) ? prev.filter((s) => s !== src) : [...prev, src]));
  };

  const runCustomSandbox = async (e: React.FormEvent) => {
    e.preventDefault();
    setRunningCustom(true);
    setError(null);
    try {
      const overrides: Record<string, number | boolean> = {};
      if (creditOverride.trim() !== '') overrides.credit_score = Number(creditOverride);
      if (incomeOverride.trim() !== '') overrides.income_monthly = Number(incomeOverride);
      if (debtOverride.trim() !== '') overrides.debt_ratio = Number(debtOverride);
      if (sanctionsOverride !== 'unchanged') overrides.sanctions_hit = sanctionsOverride === 'true';

      const res = await api.getCounterfactuals(trace.case_id, {
        omit_sources: omittedSources.length > 0 ? omittedSources : undefined,
        feature_overrides: Object.keys(overrides).length > 0 ? overrides : undefined,
      });
      setCfData(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Custom counterfactual evaluation failed');
    } finally {
      setRunningCustom(false);
    }
  };

  const resetSandbox = () => {
    setOmittedSources([]);
    setCreditOverride('');
    setIncomeOverride('');
    setDebtOverride('');
    setSanctionsOverride('unchanged');
  };

  if (loading) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-xs text-slate-500">
        Computing non-mutating counterfactual scenarios &amp; 9-probe robustness sensitivity sweep...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {error && (
        <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-3.5 text-xs text-red-700 dark:text-red-300 flex flex-wrap items-center justify-between gap-2">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadData()}
            className="rounded-md border border-red-300 dark:border-red-800 bg-white dark:bg-slate-900 px-3 py-1 font-medium hover:bg-red-100 dark:hover:bg-red-900/40 cursor-pointer"
          >
            Retry
          </button>
        </div>
      )}

      {!error && !cfData && !robData && (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 p-8 text-center text-xs text-slate-500">
          No counterfactual or robustness analysis data available for {trace.case_id}.
        </div>
      )}

      {/* Counterfactual Explorer */}
      {cfData && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <GitCompare className="w-4 h-4 text-teal-700 dark:text-teal-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Counterfactual What-If Explorer (Trace Immutable)
              </h3>
            </div>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
              hypothetical=true · original_trace_mutated={String(cfData.original_trace_mutated)} · Model v{cfData.model_version}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-mono">
                  <th className="py-2 pr-3 font-medium">scenario</th>
                  <th className="py-2 px-2 font-medium">changed inputs</th>
                  <th className="py-2 px-2 font-medium text-right">p_good</th>
                  <th className="py-2 px-2 font-medium">80% interval</th>
                  <th className="py-2 px-2 font-medium">model</th>
                  <th className="py-2 pl-2 font-medium">final action (decided_by)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono tabular-nums">
                <tr className="bg-slate-50/70 dark:bg-slate-800/40">
                  <td className="py-2.5 pr-3 font-sans font-semibold text-slate-900 dark:text-slate-100">
                    Recorded Baseline
                  </td>
                  <td className="py-2.5 px-2 text-slate-500 dark:text-slate-400">none</td>
                  <td className="py-2.5 px-2 text-right font-semibold text-slate-900 dark:text-slate-100">
                    {cfData.baseline.p_good.toFixed(4)}
                  </td>
                  <td className="py-2.5 px-2 text-slate-600 dark:text-slate-400">
                    [{cfData.baseline.p_good_interval_80[0].toFixed(2)}, {cfData.baseline.p_good_interval_80[1].toFixed(2)}]
                  </td>
                  <td className="py-2.5 px-2 text-slate-700 dark:text-slate-300">{cfData.baseline.model_action}</td>
                  <td className="py-2.5 pl-2 font-semibold text-slate-900 dark:text-slate-100">
                    {cfData.baseline.final_action} ({cfData.baseline.decided_by})
                  </td>
                </tr>

                {cfData.custom_result && (
                  <tr className="bg-teal-50/60 dark:bg-teal-950/25">
                    <td className="py-2.5 pr-3 font-sans font-semibold text-teal-800 dark:text-teal-300">
                      {cfData.custom_result.label}
                    </td>
                    <td className="py-2.5 px-2 text-teal-800 dark:text-teal-300">
                      {cfData.custom_result.changed_inputs.join(', ')}
                    </td>
                    <td className="py-2.5 px-2 text-right font-semibold text-teal-800 dark:text-teal-300">
                      {cfData.custom_result.p_good.toFixed(4)}
                    </td>
                    <td className="py-2.5 px-2 text-teal-800/80 dark:text-teal-300/80">
                      [{cfData.custom_result.p_good_interval_80[0].toFixed(2)},{' '}
                      {cfData.custom_result.p_good_interval_80[1].toFixed(2)}]
                    </td>
                    <td className="py-2.5 px-2 text-teal-800 dark:text-teal-300">{cfData.custom_result.model_action}</td>
                    <td className="py-2.5 pl-2 font-semibold text-teal-800 dark:text-teal-300">
                      {cfData.custom_result.final_action} ({cfData.custom_result.decided_by})
                    </td>
                  </tr>
                )}

                {cfData.scenarios.map((sc) => {
                  const flipped = sc.final_action !== cfData.baseline.final_action;
                  return (
                    <tr key={sc.label}>
                      <td className="py-2.5 pr-3 font-sans font-medium text-slate-900 dark:text-slate-100">
                        {sc.label}
                        <div className="text-[11px] font-normal text-slate-500 dark:text-slate-400">
                          {sc.description}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 text-slate-600 dark:text-slate-400">{sc.changed_inputs.join(', ')}</td>
                      <td className="py-2.5 px-2 text-right font-semibold text-slate-900 dark:text-slate-100">
                        {sc.p_good.toFixed(4)}
                      </td>
                      <td className="py-2.5 px-2 text-slate-600 dark:text-slate-400">
                        [{sc.p_good_interval_80[0].toFixed(2)}, {sc.p_good_interval_80[1].toFixed(2)}]
                      </td>
                      <td className="py-2.5 px-2 text-slate-700 dark:text-slate-300">{sc.model_action}</td>
                      <td
                        className={`py-2.5 pl-2 font-semibold ${
                          flipped ? 'text-teal-700 dark:text-teal-400' : 'text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {sc.final_action} ({sc.decided_by}){flipped ? ' · FLIP' : ''}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Interactive Sandbox Controls */}
          <form
            onSubmit={runCustomSandbox}
            className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4 text-xs"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                Interactive What-If Sandbox (Does not alter stored decision or audit chain)
              </span>
              <button
                type="button"
                onClick={resetSandbox}
                className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Clear Overrides</span>
              </button>
            </div>

            <div className="space-y-2">
              <div className="text-[11px] font-medium text-slate-600 dark:text-slate-400">
                Drop Sources Counterfactually:
              </div>
              <div className="flex flex-wrap gap-2">
                {uniqueSources.map((src) => {
                  const selected = omittedSources.includes(src);
                  return (
                    <button
                      key={src}
                      type="button"
                      onClick={() => toggleSourceOmit(src)}
                      className={`px-2.5 py-1 rounded-md border font-mono text-[11px] transition-colors cursor-pointer ${
                        selected
                          ? 'border-red-500 bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                          : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {selected ? `omit ${src}` : src}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div>
                <label className="block font-mono text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                  credit_score
                </label>
                <input
                  type="number"
                  min={300}
                  max={850}
                  placeholder="unchanged"
                  value={creditOverride}
                  onChange={(e) => setCreditOverride(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-mono text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                  income_monthly
                </label>
                <input
                  type="number"
                  min={0}
                  step="any"
                  placeholder="unchanged"
                  value={incomeOverride}
                  onChange={(e) => setIncomeOverride(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-mono text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                  debt_ratio
                </label>
                <input
                  type="number"
                  min={0}
                  max={1}
                  step="0.01"
                  placeholder="unchanged"
                  value={debtOverride}
                  onChange={(e) => setDebtOverride(e.target.value)}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 font-mono text-slate-900 dark:text-slate-100"
                />
              </div>
              <div>
                <label className="block font-mono text-[11px] text-slate-500 dark:text-slate-400 mb-1">
                  sanctions_hit
                </label>
                <select
                  value={sanctionsOverride}
                  onChange={(e) => setSanctionsOverride(e.target.value as 'unchanged' | 'false' | 'true')}
                  className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 font-mono text-slate-900 dark:text-slate-100"
                >
                  <option value="unchanged">unchanged</option>
                  <option value="false">False</option>
                  <option value="true">True</option>
                </select>
              </div>
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={runningCustom}
                className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 px-4 py-2 text-xs font-semibold text-white dark:text-slate-900 hover:opacity-90 cursor-pointer disabled:opacity-50"
              >
                <Play className="w-3.5 h-3.5" />
                <span>{runningCustom ? 'Simulating...' : 'Run Hypothetical Evaluation'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Decision Robustness & Bounded Sensitivity Analysis */}
      {robData && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-teal-700 dark:text-teal-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Bounded Robustness &amp; Sensitivity Sweep
              </h3>
            </div>
            <div className="text-xs font-mono tabular-nums">
              Final Decision:{' '}
              <strong
                className={
                  robData.stability_label === 'STABLE'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-amber-700 dark:text-amber-400'
                }
              >
                {robData.stability_label}
              </strong>{' '}
              ({robData.final_action_flips}/{robData.perturbations_tested} flips) · Model Lean:{' '}
              <strong>{robData.model_stability_label}</strong> ({robData.model_action_flips} flips)
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs font-mono tabular-nums">
            <div>
              <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">Baseline p(good)</div>
              <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                {robData.baseline_p_good.toFixed(4)}
              </div>
            </div>
            <div>
              <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">Min / Max Perturbed p(good)</div>
              <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                {robData.min_p_good.toFixed(3)} – {robData.max_p_good.toFixed(3)}
              </div>
            </div>
            <div>
              <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">Sensitivity Spread</div>
              <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                {robData.p_good_spread.toFixed(4)}
              </div>
            </div>
            <div>
              <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">Primary Driver Category</div>
              <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                {robData.instability_drivers[0]
                  ? `${robData.instability_drivers[0].category} (±${robData.instability_drivers[0].max_abs_p_shift.toFixed(3)})`
                  : '—'}
              </div>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-mono">
                  <th className="py-2 pr-3 font-medium">perturbation probe</th>
                  <th className="py-2 px-2 font-medium">category</th>
                  <th className="py-2 px-2 font-medium text-right">p_good</th>
                  <th className="py-2 px-2 font-medium text-right">delta</th>
                  <th className="py-2 px-2 font-medium">model</th>
                  <th className="py-2 pl-2 font-medium">final action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono tabular-nums">
                {robData.perturbations.map((p) => (
                  <tr key={p.name}>
                    <td className="py-2 pr-3 font-sans text-slate-800 dark:text-slate-200">{p.name}</td>
                    <td className="py-2 px-2 text-slate-500 dark:text-slate-400">{p.category}</td>
                    <td className="py-2 px-2 text-right text-slate-900 dark:text-slate-100">{p.p_good.toFixed(4)}</td>
                    <td
                      className={`py-2 px-2 text-right ${
                        p.delta_p_good > 0
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : p.delta_p_good < 0
                            ? 'text-red-700 dark:text-red-400'
                            : 'text-slate-500'
                      }`}
                    >
                      {p.delta_p_good >= 0 ? '+' : ''}
                      {p.delta_p_good.toFixed(4)}
                    </td>
                    <td className="py-2 px-2 text-slate-700 dark:text-slate-300">
                      {p.model_action}
                      {p.model_changed ? ' *' : ''}
                    </td>
                    <td
                      className={`py-2 pl-2 font-semibold ${
                        p.final_changed ? 'text-amber-700 dark:text-amber-400' : 'text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {p.final_action} ({p.decided_by})
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex items-start gap-2 pt-2 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-500 dark:text-slate-400">
            <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5 text-slate-400" />
            <span>{robData.methodology_note}</span>
          </div>
        </div>
      )}
    </div>
  );
};
