import React, { useState } from 'react';
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Database,
  FlaskConical,
  Layers,
  Play,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { api } from '../api/client';
import type { CaseBundle, DecisionAction, EngineMeta, SystemHealth } from '../types/trustchain';

interface DashboardViewProps {
  meta: EngineMeta;
  health: SystemHealth | null;
  onMetaUpdated: (nextMeta: EngineMeta) => void;
  onInspectCase: (caseId: string) => void;
  onRunDemoBundle: (bundle: CaseBundle) => void;
  onNavigateTab: (tab: 'decisions' | 'showcase' | 'simulation' | 'validation' | 'governance') => void;
}

function actionTextClass(action: DecisionAction): string {
  if (action === 'APPROVE') return 'text-emerald-700 dark:text-emerald-400';
  if (action === 'DENY') return 'text-red-700 dark:text-red-400';
  return 'text-amber-700 dark:text-amber-400';
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  meta,
  health,
  onMetaUpdated,
  onInspectCase,
  onRunDemoBundle,
  onNavigateTab,
}) => {
  const [seeding, setSeeding] = useState(false);
  const [launchingId, setLaunchingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const dash = meta.dashboard;
  const total = dash?.total_decisions ?? meta.cases.length;
  const approved = dash?.approved_count ?? meta.cases.filter((c) => c.action === 'APPROVE').length;
  const denied = dash?.denied_count ?? meta.cases.filter((c) => c.action === 'DENY').length;
  const escalated = dash?.escalated_count ?? meta.cases.filter((c) => c.action === 'ESCALATE').length;
  const overrides = dash?.policy_override_count ?? meta.cases.filter((c) => c.action !== c.model_action).length;
  const overrideRate = dash?.policy_override_rate ?? (total > 0 ? overrides / total : 0);
  const conflictRate = dash?.conflict_rate ?? 0;
  const missingRate = dash?.missing_rate ?? 0;
  const avgComp = dash?.avg_completeness ?? null;
  const meanP = dash?.mean_p_good ?? null;
  const meanWidth = dash?.mean_interval_width ?? null;

  const activeVer = meta.engine_version ?? meta.snapshot.version;
  const recentRows = dash?.recent_activity ?? [];

  const handleSeedShowcase = async () => {
    setSeeding(true);
    setError(null);
    try {
      const next = await api.seedShowcase();
      onMetaUpdated(next);
      onInspectCase('DEMO-001');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to seed showcase portfolio');
    } finally {
      setSeeding(false);
    }
  };

  const handleLaunchPreset = async (cid: 'CLEAN-001' | 'SANC-002' | 'DEMO-001') => {
    setLaunchingId(cid);
    setError(null);
    try {
      if (meta.cases.some((c) => c.case_id === cid)) {
        onInspectCase(cid);
      } else {
        const bundle = await api.runDemoCase(cid);
        onRunDemoBundle(bundle);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to launch ${cid}`);
    } finally {
      setLaunchingId(null);
    }
  };

  const appPct = total > 0 ? (approved / total) * 100 : 0;
  const denyPct = total > 0 ? (denied / total) * 100 : 0;
  const escPct = total > 0 ? (escalated / total) * 100 : 0;

  return (
    <div className="space-y-6">
      {/* Command Header */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
            SNH-AI-05 · SELF-AUDITING AI DECISION INTELLIGENCE PLATFORM
          </div>
          <h1 className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
            Decision Accountability Command Centre
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-400 max-w-2xl">
            Every recommendation passes through multi-source resolution, uncertainty quantification, safety policy gates, and SHA-256 hash-chained audit logging.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleSeedShowcase}
            disabled={seeding}
            className="inline-flex items-center gap-2 rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 px-4 py-2 text-xs font-semibold text-white transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{seeding ? 'Loading Portfolio...' : 'Load 3 Showcase Cases'}</span>
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('showcase')}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700/70 whitespace-nowrap cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5 text-teal-700 dark:text-teal-400" />
            <span>Interactive Demo Tour</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-3.5 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Primary KPI Grid (live engine computations only) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Audited Decisions</div>
          <div className="text-2xl font-display font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {total}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {approved} ok · {denied} deny · {escalated} esc
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Policy Overrides</div>
          <div className="text-2xl font-display font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400">
            {overrides}{' '}
            <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
              ({(overrideRate * 100).toFixed(0)}%)
            </span>
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            Conflict rate {(conflictRate * 100).toFixed(0)}%
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Mean p(good) &amp; Width</div>
          <div className="text-2xl font-display font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {meanP !== null ? meanP.toFixed(3) : '—'}
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            80% width: {meanWidth !== null ? meanWidth.toFixed(3) : '—'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Outcomes &amp; Brier</div>
          <div className="text-2xl font-display font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {meta.metrics.n}{' '}
            <span className="text-xs font-normal text-slate-500 dark:text-slate-400">
              {meta.metrics.brier !== undefined ? `· ${meta.metrics.brier.toFixed(3)}` : ''}
            </span>
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            Completeness: {avgComp !== null ? `${(avgComp * 100).toFixed(0)}%` : '—'}
          </div>
        </div>

        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-1.5">
          <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Audit Chain &amp; Engine</div>
          <div className="flex items-center gap-1.5 text-2xl font-display font-bold font-mono tabular-nums text-slate-900 dark:text-slate-100">
            {meta.log_verify.ok ? (
              <ShieldCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            ) : (
              <ShieldAlert className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0" />
            )}
            <span>v{activeVer}</span>
          </div>
          <div className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {meta.log_entries.length} entries · verify={String(meta.log_verify.ok)}
          </div>
        </div>
      </div>

      {/* Distribution Bar + Showcase Scenarios + System Diagnostics */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Three Deterministic Hackathon Showcase Scenarios
            </h2>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
              One-click live evaluation &amp; trace launch
            </span>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {(
              [
                {
                  id: 'CLEAN-001' as const,
                  title: '1. Clean Verified Approval',
                  desc: 'Corroborated bureau, bank statement, and KYC screening; narrow 80% uncertainty band clears auto-approval.',
                  expected: 'APPROVE · model',
                  tone: 'text-emerald-700 dark:text-emerald-400',
                },
                {
                  id: 'SANC-002' as const,
                  title: '2. Sanctions Compliance Block',
                  desc: 'Strong financial profile paired with sanctions_hit=True from authoritative kyc_provider.',
                  expected: 'DENY · policy:P-001',
                  tone: 'text-red-700 dark:text-red-400',
                },
                {
                  id: 'DEMO-001' as const,
                  title: '3. Conflicting Evidence Escalation',
                  desc: 'High self-reported credit/income vs. adverse bureau/bank feeds plus missing collateral.',
                  expected: 'ESCALATE · policy:P-006',
                  tone: 'text-amber-700 dark:text-amber-400',
                },
              ]
            ).map((sc) => {
              const exists = meta.cases.some((c) => c.case_id === sc.id);
              return (
                <div key={sc.id} className="py-3.5 first:pt-0 last:pb-0 flex flex-wrap items-center justify-between gap-3">
                  <div className="space-y-0.5 min-w-0 flex-1">
                    <div className="flex flex-wrap items-baseline gap-2 text-xs">
                      <span className="font-mono font-bold text-slate-900 dark:text-slate-100">{sc.id}</span>
                      <span className="font-semibold text-slate-800 dark:text-slate-200">{sc.title}</span>
                      <span className={`font-mono font-medium ${sc.tone}`}>{sc.expected}</span>
                    </div>
                    <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">{sc.desc}</p>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleLaunchPreset(sc.id)}
                    disabled={launchingId === sc.id}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                  >
                    <span>
                      {launchingId === sc.id ? 'Running...' : exists ? 'Inspect Trace' : 'Run & Inspect'}
                    </span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex items-baseline justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Portfolio Mix &amp; Engine Runtime
            </h2>
            <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
              {health?.bridge_alive ? 'Python bridge active' : 'Bridge on standby'}
            </span>
          </div>

          <div className="space-y-2 text-xs">
            <div className="flex justify-between font-mono tabular-nums text-slate-600 dark:text-slate-400">
              <span>Decision Action Split</span>
              <span>
                {approved} APPROVE · {denied} DENY · {escalated} ESCALATE
              </span>
            </div>
            <div className="h-3 w-full rounded bg-slate-100 dark:bg-slate-800 overflow-hidden flex">
              {appPct > 0 && <div style={{ width: `${appPct}%` }} className="bg-emerald-600 dark:bg-emerald-500" />}
              {escPct > 0 && <div style={{ width: `${escPct}%` }} className="bg-amber-500 dark:bg-amber-400" />}
              {denyPct > 0 && <div style={{ width: `${denyPct}%` }} className="bg-red-600 dark:bg-red-500" />}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-1 text-xs font-mono tabular-nums">
            <div>
              <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">Missing-Data Cases</div>
              <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                {dash?.missing_cases_count ?? 0} ({(missingRate * 100).toFixed(0)}%)
              </div>
            </div>
            <div>
              <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">Model Registry Versions</div>
              <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                {meta.model_registry?.length ?? 1} snapshots
              </div>
            </div>
            <div>
              <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">Node RSS / Uptime</div>
              <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                {health ? `${health.memory_rss_mb} MB · ${health.uptime_s}s` : '—'}
              </div>
            </div>
            <div>
              <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">Meta Read Cache</div>
              <div className="font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                {health ? `${health.cache.meta_hits} hits / ${health.cache.meta_misses} misses` : '—'}
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => onNavigateTab('simulation')}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <FlaskConical className="w-3.5 h-3.5 shrink-0" />
              <span>800-Loan Sim</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('validation')}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Database className="w-3.5 h-3.5 shrink-0" />
              <span>Validation Lab</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigateTab('governance')}
              className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Layers className="w-3.5 h-3.5 shrink-0" />
              <span>Model Registry</span>
            </button>
          </div>
        </div>
      </div>

      {/* Recent Audited Decisions Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Activity className="w-4 h-4 text-teal-700 dark:text-teal-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Recent Decision Activity
            </h2>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('decisions')}
            className="text-xs font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
          >
            Open Full Decision Workbench →
          </button>
        </div>

        {recentRows.length === 0 ? (
          <div className="py-8 text-center space-y-2">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No audited decisions recorded yet in this engine state. Click <strong>Load 3 Showcase Cases</strong> above to populate CLEAN-001, SANC-002, and DEMO-001.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-mono">
                  <th className="py-2 pr-3 font-medium">case_id</th>
                  <th className="py-2 px-2 font-medium">stage 1 (model)</th>
                  <th className="py-2 px-2 font-medium">stage 2 (final)</th>
                  <th className="py-2 px-2 font-medium">decided_by</th>
                  <th className="py-2 px-2 font-medium text-right">p_good</th>
                  <th className="py-2 px-2 font-medium text-right">conflicts / missing</th>
                  <th className="py-2 px-2 font-medium">outcome</th>
                  <th className="py-2 pl-2 text-right font-medium">model</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono tabular-nums">
                {recentRows.map((row) => (
                  <tr
                    key={row.case_id}
                    onClick={() => onInspectCase(row.case_id)}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer transition-colors"
                  >
                    <td className="py-2.5 pr-3 font-semibold text-teal-700 dark:text-teal-400">{row.case_id}</td>
                    <td className="py-2.5 px-2 text-slate-600 dark:text-slate-400">{row.model_action}</td>
                    <td className={`py-2.5 px-2 font-semibold ${actionTextClass(row.action)}`}>{row.action}</td>
                    <td className="py-2.5 px-2 text-slate-700 dark:text-slate-300">{row.decided_by}</td>
                    <td className="py-2.5 px-2 text-right text-slate-900 dark:text-slate-100">
                      {row.p_good.toFixed(3)}
                    </td>
                    <td className="py-2.5 px-2 text-right text-slate-600 dark:text-slate-400">
                      {row.conflicts_count} / {row.missing_count}
                    </td>
                    <td className="py-2.5 px-2">
                      {row.has_outcome ? (
                        <span className="inline-flex items-center gap-1 text-slate-800 dark:text-slate-200">
                          <CheckCircle2 className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                          <span>{row.outcome_label}</span>
                        </span>
                      ) : (
                        <span className="text-slate-400">pending</span>
                      )}
                    </td>
                    <td className="py-2.5 pl-2 text-right text-slate-500 dark:text-slate-400">v{row.model_version}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
