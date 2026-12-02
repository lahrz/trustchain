import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileCode2,
  GitBranch,
  ListChecks,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { api } from '../api/client';
import type { CaseBundle, DecisionAction } from '../types/trustchain';
import { EvidenceGraphView } from './EvidenceGraphView';

interface TraceInspectorProps {
  bundle: CaseBundle;
  onOutcomeRecorded?: (updated: CaseBundle) => void;
  readOnlyOutcome?: boolean;
  graphSource?: 'engine' | 'sim';
}

function actionStyle(action: DecisionAction) {
  switch (action) {
    case 'APPROVE':
      return {
        icon: CheckCircle2,
        text: 'text-emerald-700 dark:text-emerald-400',
        border: 'border-emerald-200 dark:border-emerald-900/60',
        bg: 'bg-emerald-50/70 dark:bg-emerald-950/30',
      };
    case 'DENY':
      return {
        icon: XCircle,
        text: 'text-red-700 dark:text-red-400',
        border: 'border-red-200 dark:border-red-900/60',
        bg: 'bg-red-50/70 dark:bg-red-950/30',
      };
    default:
      return {
        icon: AlertTriangle,
        text: 'text-amber-700 dark:text-amber-400',
        border: 'border-amber-200 dark:border-amber-900/60',
        bg: 'bg-amber-50/70 dark:bg-amber-950/30',
      };
  }
}

export const TraceInspector: React.FC<TraceInspectorProps> = ({
  bundle,
  onOutcomeRecorded,
  readOnlyOutcome = false,
  graphSource = 'engine',
}) => {
  const { trace, outcome, card, mermaid } = bundle;
  const [tab, setTab] = useState<'overview' | 'reasoning' | 'graph' | 'raw'>('overview');
  const [opFilter, setOpFilter] = useState<string>('ALL');
  const [replayState, setReplayState] = useState<{
    loading: boolean;
    result: { ok: boolean; replay_digest: string; recomputed_digest: string } | null;
    error: string | null;
  }>({ loading: false, result: null, error: null });

  const [outcomeNotes, setOutcomeNotes] = useState('defaulted at month 7');
  const [submittingOutcome, setSubmittingOutcome] = useState(false);
  const [outcomeError, setOutcomeError] = useState<string | null>(null);

  const d = trace.decision;
  const u = trace.uncertainty;
  const c = trace.confidence;
  const cfg = trace.config_snapshot;
  const sty = actionStyle(d.action);
  const ActionIcon = sty.icon;

  const sortedContribs = useMemo(
    () => [...trace.evidence.contributions].sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution)),
    [trace.evidence.contributions]
  );

  const maxAbsContrib = useMemo(
    () => Math.max(0.5, ...sortedContribs.map((item) => Math.abs(item.contribution))),
    [sortedContribs]
  );

  const opTypes = useMemo(() => {
    const set = new Set(trace.reasoning_path.map((s) => s.op));
    return ['ALL', ...Array.from(set)];
  }, [trace.reasoning_path]);

  const filteredSteps = useMemo(
    () =>
      opFilter === 'ALL'
        ? trace.reasoning_path
        : trace.reasoning_path.filter((s) => s.op === opFilter),
    [trace.reasoning_path, opFilter]
  );

  const handleReplay = async () => {
    setReplayState({ loading: true, result: null, error: null });
    try {
      const res = await api.replayCheck(trace.case_id);
      setReplayState({ loading: false, result: res, error: null });
    } catch (err) {
      setReplayState({
        loading: false,
        result: null,
        error: err instanceof Error ? err.message : 'Replay check failed',
      });
    }
  };

  const handleRecordOutcome = async (actualGood: boolean) => {
    setSubmittingOutcome(true);
    setOutcomeError(null);
    try {
      const updated = await api.recordOutcome(trace.case_id, actualGood, outcomeNotes);
      onOutcomeRecorded?.(updated);
    } catch (err) {
      setOutcomeError(err instanceof Error ? err.message : 'Failed to record outcome');
    } finally {
      setSubmittingOutcome(false);
    }
  };

  const downloadFile = (filename: string, content: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const pLo = u.p_good_interval_80[0];
  const pHi = u.p_good_interval_80[1];

  return (
    <div className="space-y-6">
      {/* Decision Summary Header */}
      <motion.section
        key={trace.trace_id}
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
        className={`rounded-xl border ${sty.border} ${sty.bg} p-5`}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="text-xs font-mono text-slate-600 dark:text-slate-400 tabular-nums">
              case={trace.case_id} · trace={trace.trace_id} · model v{trace.model_version} · {trace.schema}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <div className={`inline-flex items-center gap-2 text-2xl font-bold tracking-tight ${sty.text}`}>
                <ActionIcon className="w-6 h-6 shrink-0" />
                <span>DECISION: {d.action}</span>
              </div>
              <span className="text-sm text-slate-700 dark:text-slate-300">
                decided by <span className="font-mono font-medium">{d.decided_by}</span> · model said{' '}
                <span className="font-mono font-medium">{d.model_action}</span>
              </span>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Reason: <span className="font-mono">{d.reason}</span>
              {Object.keys(trace.inputs.context || {}).length > 0 && (
                <>
                  {' · '}Context:{' '}
                  <span className="font-mono">
                    {Object.entries(trace.inputs.context)
                      .map(([k, v]) => `${k}=${String(v)}`)
                      .join(', ')}
                  </span>
                </>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!readOnlyOutcome && (
              <button
                type="button"
                onClick={handleReplay}
                disabled={replayState.loading}
                className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${replayState.loading ? 'animate-spin' : ''}`} />
                <span>Replay Check</span>
              </button>
            )}
            <button
              type="button"
              onClick={() =>
                downloadFile(
                  `trace_${trace.case_id}.json`,
                  JSON.stringify({ trace, outcome }, null, 2),
                  'application/json'
                )
              }
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Export Trace JSON</span>
            </button>
          </div>
        </div>

        {/* Replay verification banner */}
        {replayState.result && (
          <div className="mt-4 pt-3 border-t border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center gap-2 text-xs font-mono">
            {replayState.result.ok ? (
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            ) : (
              <ShieldAlert className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />
            )}
            <span className="font-semibold text-slate-900 dark:text-slate-100">
              Replay check (deterministic re-execution matches trace): {String(replayState.result.ok)}
            </span>
            <span className="text-slate-500 dark:text-slate-400 truncate">
              digest={replayState.result.replay_digest.slice(0, 24)}…
            </span>
          </div>
        )}
        {replayState.error && (
          <div className="mt-3 text-xs text-red-600 dark:text-red-400">{replayState.error}</div>
        )}

        {/* Probability + 80% Uncertainty Interval Gauge */}
        <div className="mt-5 pt-4 border-t border-slate-200/80 dark:border-slate-800/80 space-y-3">
          <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
            <div className="font-medium text-slate-700 dark:text-slate-300">
              p(good) = <span className="font-mono font-semibold text-sm text-slate-900 dark:text-slate-100 tabular-nums">{u.p_good.toFixed(3)}</span>
              {' · '}
              80% interval = <span className="font-mono tabular-nums">[{pLo.toFixed(4)}, {pHi.toFixed(4)}]</span>
            </div>
            <div className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              deny_thr={cfg.deny_thr} · p_lo_floor={cfg.p_lo_floor} · approve_thr={cfg.approve_thr}
            </div>
          </div>

          <div className="relative h-4 rounded-md bg-slate-200/80 dark:bg-slate-800 overflow-hidden">
            {/* Threshold markers */}
            <div
              className="absolute inset-y-0 border-l border-dashed border-red-500/70 z-10"
              style={{ left: `${cfg.deny_thr * 100}%` }}
              title={`deny_thr=${cfg.deny_thr}`}
            />
            <div
              className="absolute inset-y-0 border-l border-dashed border-amber-500/70 z-10"
              style={{ left: `${cfg.p_lo_floor * 100}%` }}
              title={`p_lo_floor=${cfg.p_lo_floor}`}
            />
            <div
              className="absolute inset-y-0 border-l border-dashed border-emerald-600/80 z-10"
              style={{ left: `${cfg.approve_thr * 100}%` }}
              title={`approve_thr=${cfg.approve_thr}`}
            />

            {/* 80% confidence interval band */}
            <motion.div
              initial={{ opacity: 0, scaleX: 0 }}
              animate={{ opacity: 1, scaleX: 1 }}
              transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
              style={{
                left: `${pLo * 100}%`,
                width: `${Math.max(1, (pHi - pLo) * 100)}%`,
                transformOrigin: 'left',
              }}
              className="absolute inset-y-0.5 rounded bg-teal-600/30 dark:bg-teal-400/30 border border-teal-600/60 dark:border-teal-400/60"
            />
            {/* Point estimate pin */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.25, delay: 0.1 }}
              style={{ left: `calc(${u.p_good * 100}% - 2px)` }}
              className="absolute inset-y-0 w-1 bg-slate-900 dark:bg-white rounded-xs z-20"
            />
          </div>

          {/* Tabular KPI grid */}
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-4 pt-2 text-xs">
            <div>
              <div className="text-slate-500 dark:text-slate-400">decision-confidence</div>
              <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                {c.decision_confidence.toFixed(3)}
              </div>
            </div>
            <div>
              <div className="text-slate-500 dark:text-slate-400">completeness</div>
              <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                {u.data_completeness.toFixed(2)}
              </div>
            </div>
            <div>
              <div className="text-slate-500 dark:text-slate-400">max-conflict</div>
              <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                {u.max_source_conflict.toFixed(2)}
              </div>
            </div>
            <div>
              <div className="text-slate-500 dark:text-slate-400">mean-source-reliability</div>
              <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                {u.mean_source_reliability.toFixed(2)}
              </div>
            </div>
            <div>
              <div className="text-slate-500 dark:text-slate-400">logit / sd</div>
              <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                {u.logit >= 0 ? '+' : ''}{u.logit.toFixed(3)} ± {u.logit_sd.toFixed(2)}
              </div>
            </div>
            <div>
              <div className="text-slate-500 dark:text-slate-400">shrink</div>
              <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                ×{u.shrink.toFixed(2)}
              </div>
            </div>
            <div>
              <div className="text-slate-500 dark:text-slate-400">calibration (a, b)</div>
              <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                {c.calibration.a.toFixed(2)}, {c.calibration.b.toFixed(2)}
              </div>
            </div>
          </div>
        </div>
      </motion.section>

      {/* Segmented Inspector Navigation */}
      <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800/90 overflow-x-auto">
        {(
          [
            { id: 'overview', label: 'Audit Card', icon: ShieldCheck },
            { id: 'reasoning', label: `Reasoning Path (${trace.reasoning_path.length})`, icon: ListChecks },
            { id: 'graph', label: `Evidence Graph (${trace.graph.nodes.length})`, icon: GitBranch },
            { id: 'raw', label: 'Raw Card & JSON', icon: FileCode2 },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = tab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              className={`relative inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'text-slate-900 dark:text-slate-100'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {active && (
                <motion.span
                  layoutId={`trace-tab-${trace.trace_id}`}
                  transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                  className="absolute inset-0 rounded-md bg-white dark:bg-slate-900 shadow-xs"
                />
              )}
              <Icon className="relative z-10 w-3.5 h-3.5" />
              <span className="relative z-10">{item.label}</span>
            </button>
          );
        })}
      </div>

      <AnimatePresence mode="wait">
        {tab === 'overview' && (
          <motion.div
            key="overview"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16 }}
            className="space-y-6"
          >
            {/* Evidence Contributions */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2 pb-4 border-b border-slate-200 dark:border-slate-800">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  EVIDENCE → CONTRIBUTION (log-odds) [provenance]
                </h3>
                <span className="text-xs text-slate-500 dark:text-slate-400">
                  + SUPPORTS_APPROVAL · − SUPPORTS_DENIAL
                </span>
              </div>

              {sortedContribs.length === 0 ? (
                <p className="py-6 text-sm text-slate-500 dark:text-slate-400">
                  No model feature observations supplied.
                </p>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {sortedContribs.map((item, idx) => {
                    const pct = Math.min(100, (Math.abs(item.contribution) / maxAbsContrib) * 100);
                    const pos = item.contribution >= 0;
                    return (
                      <div key={item.feature} className="py-3 grid grid-cols-1 lg:grid-cols-12 gap-3 items-center text-xs">
                        <div className="lg:col-span-3">
                          <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {item.feature}
                          </div>
                          <div className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                            val={item.value} · sig={item.signal >= 0 ? '+' : ''}{item.signal.toFixed(2)} · w={item.weight.toFixed(2)}
                          </div>
                        </div>

                        <div className="lg:col-span-5 flex items-center gap-3">
                          <span
                            className={`w-16 text-right font-mono font-semibold tabular-nums shrink-0 ${
                              pos ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'
                            }`}
                          >
                            {pos ? '+' : ''}{item.contribution.toFixed(3)}
                          </span>
                          <div className="flex-1 grid grid-cols-2 h-3 rounded bg-slate-100 dark:bg-slate-800 overflow-hidden">
                            <div className="flex justify-end border-r border-slate-300 dark:border-slate-700">
                              {!pos && (
                                <motion.div
                                  initial={{ scaleX: 0 }}
                                  animate={{ scaleX: 1 }}
                                  transition={{ duration: 0.3, delay: idx * 0.03 }}
                                  style={{ width: `${pct}%`, transformOrigin: 'right' }}
                                  className="h-full bg-red-500 dark:bg-red-500/90"
                                />
                              )}
                            </div>
                            <div className="flex justify-start">
                              {pos && (
                                <motion.div
                                  initial={{ scaleX: 0 }}
                                  animate={{ scaleX: 1 }}
                                  transition={{ duration: 0.3, delay: idx * 0.03 }}
                                  style={{ width: `${pct}%`, transformOrigin: 'left' }}
                                  className="h-full bg-emerald-600 dark:bg-emerald-500/90"
                                />
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="lg:col-span-4 text-slate-600 dark:text-slate-300 font-mono tabular-nums lg:text-right">
                          ← {item.sources.join(', ')} (rel {item.reliability.toFixed(2)}
                          {item.conflict_severity > 0 ? `, conflict ${item.conflict_severity.toFixed(2)}` : ''})
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Conflicts & Missing Info & Policies (3-column clean grid, single elevation) */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              {/* Conflicting Evidence */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 pb-3 border-b border-slate-200 dark:border-slate-800">
                  CONFLICTING EVIDENCE ({trace.conflicts.length})
                </h3>
                {trace.conflicts.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">none</p>
                ) : (
                  <div className="space-y-4">
                    {trace.conflicts.map((k, idx) => (
                      <div key={idx} className="text-xs space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono font-semibold text-amber-700 dark:text-amber-400">
                            {k.type === 'SOURCE_DISAGREEMENT' ? k.feature : 'SIGNAL_TENSION'}
                          </span>
                          <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                            severity {k.severity.toFixed(2)}
                          </span>
                        </div>
                        {k.type === 'SOURCE_DISAGREEMENT' && k.observations ? (
                          <>
                            <ul className="space-y-0.5 text-slate-600 dark:text-slate-300 font-mono">
                              {k.observations.map((o) => (
                                <li key={o.obs_id}>
                                  {o.source}={String(o.value)} (rel {o.eff_reliability.toFixed(2)})
                                </li>
                              ))}
                            </ul>
                            <div className="text-slate-500 dark:text-slate-400 font-mono">
                              ⇒ {k.resolution} → <strong className="text-slate-900 dark:text-slate-100">{String(k.resolved_value)}</strong>
                            </div>
                          </>
                        ) : (
                          <div className="text-slate-600 dark:text-slate-300 space-y-1">
                            <div className="font-mono">
                              for={k.strongest_for?.join(', ')} · against={k.strongest_against?.join(', ')}
                            </div>
                            <p className="text-slate-500 dark:text-slate-400">{k.note}</p>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Missing Information */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 pb-3 border-b border-slate-200 dark:border-slate-800">
                  MISSING INFORMATION ({trace.missing_information.length})
                </h3>
                {trace.missing_information.length === 0 ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">none</p>
                ) : (
                  <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                    {trace.missing_information.map((m) => (
                      <div key={m.field} className="py-2 first:pt-0 last:pb-0 text-xs flex items-baseline justify-between gap-2">
                        <div>
                          <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">{m.field}</span>
                          {m.required && (
                            <span className="ml-1.5 font-mono text-amber-700 dark:text-amber-400">(REQUIRED)</span>
                          )}
                          {m.note && <span className="ml-1.5 text-slate-500 dark:text-slate-400">· {m.note}</span>}
                        </div>
                        <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400 shrink-0">
                          ±{m.expected_logit_swing.toFixed(2)} logit
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Policy Constraints */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 pb-3 border-b border-slate-200 dark:border-slate-800">
                  POLICY CONSTRAINTS ({trace.policy.evaluations.filter((p) => p.triggered).length} fired)
                </h3>
                <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
                  {trace.policy.evaluations.map((p) => (
                    <div key={p.policy_id} className="py-2 first:pt-0 last:pb-0 text-xs space-y-0.5">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`font-mono font-semibold ${
                            p.triggered
                              ? p.effect === 'DENY'
                                ? 'text-red-700 dark:text-red-400'
                                : 'text-amber-700 dark:text-amber-400'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {p.policy_id} {p.name}
                        </span>
                        <span className="font-mono text-slate-500 dark:text-slate-400">
                          {p.triggered ? `FIRED → ${p.effect}` : 'clear'}
                        </span>
                      </div>
                      <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400">{p.detail}</div>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* Outcome Feedback, Error Attribution & Learning Update */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  OUTCOME FEEDBACK, ERROR ATTRIBUTION &amp; LEARNING
                </h3>
                {outcome && (
                  <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-300">
                    OUTCOME: {outcome.actual_outcome} ⇒ {outcome.classification} · brier={outcome.brier}
                  </span>
                )}
              </div>

              {!outcome ? (
                readOnlyOutcome ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400">No outcome recorded for this case.</p>
                ) : (
                  <div className="space-y-4">
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                      Record the delayed ground-truth outcome (<span className="font-mono">GOOD</span> or{' '}
                      <span className="font-mono">DEFAULT</span>) to run error attribution, counterfactual leave-one-source-out checks,
                      and update source reliability, model weights, and calibration.
                    </p>
                    <div className="flex flex-col sm:flex-row gap-3">
                      <input
                        type="text"
                        value={outcomeNotes}
                        onChange={(e) => setOutcomeNotes(e.target.value)}
                        placeholder="Outcome notes (e.g., defaulted at month 7)"
                        className="flex-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500"
                      />
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={submittingOutcome}
                          onClick={() => handleRecordOutcome(true)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 hover:bg-emerald-800 px-4 py-2 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Record GOOD</span>
                        </button>
                        <button
                          type="button"
                          disabled={submittingOutcome}
                          onClick={() => handleRecordOutcome(false)}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-red-700 hover:bg-red-800 px-4 py-2 text-xs font-medium text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>Record DEFAULT</span>
                        </button>
                      </div>
                    </div>
                    {outcomeError && <p className="text-xs text-red-600 dark:text-red-400">{outcomeError}</p>}
                  </div>
                )
              ) : (
                <div className="space-y-5">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-xs">
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">Actual Outcome</div>
                      <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                        {outcome.actual_outcome}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">Classification</div>
                      <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                        {outcome.classification}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">Brier Score</div>
                      <div className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums mt-0.5">
                        {outcome.brier}
                      </div>
                    </div>
                    <div>
                      <div className="text-slate-500 dark:text-slate-400">Notes</div>
                      <div className="font-mono text-slate-700 dark:text-slate-300 mt-0.5">
                        {outcome.notes || '—'}
                      </div>
                    </div>
                  </div>

                  {outcome.error_attribution && (
                    <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-4">
                      <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                          ERROR ATTRIBUTION: primary={outcome.error_attribution.primary_cause}
                        </div>
                        <div className="text-xs font-mono text-red-700 dark:text-red-400">
                          blamed sources: {outcome.error_attribution.blamed_sources.join(', ') || 'none'}
                        </div>
                      </div>

                      <p className="text-xs text-slate-700 dark:text-slate-300">
                        remedy: {outcome.error_attribution.recommended_remediation}
                      </p>

                      {/* Cause Distribution Bars */}
                      <div className="space-y-2">
                        {Object.entries(outcome.error_attribution.cause_distribution).map(([cause, share]) => (
                          <div key={cause} className="grid grid-cols-12 items-center gap-3 text-xs">
                            <div className="col-span-5 sm:col-span-4 font-mono text-slate-700 dark:text-slate-300 truncate">
                              {cause}
                            </div>
                            <div className="col-span-5 sm:col-span-6 h-2.5 rounded bg-slate-100 dark:bg-slate-800 overflow-hidden">
                              <motion.div
                                initial={{ scaleX: 0 }}
                                animate={{ scaleX: 1 }}
                                transition={{ duration: 0.3 }}
                                style={{ width: `${share * 100}%`, transformOrigin: 'left' }}
                                className="h-full bg-teal-600 dark:bg-teal-500"
                              />
                            </div>
                            <div className="col-span-2 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100">
                              {(share * 100).toFixed(0)}%
                            </div>
                          </div>
                        ))}
                      </div>

                      {/* Counterfactual Sources Table */}
                      <div>
                        <div className="text-xs font-semibold text-slate-800 dark:text-slate-200 mb-2">
                          Counterfactual Leave-One-Source-Out Check
                        </div>
                        <div className="overflow-x-auto">
                          <table className="w-full text-xs text-left border-collapse">
                            <thead>
                              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-mono">
                                <th className="py-2 pr-3 font-medium">source</th>
                                <th className="py-2 px-3 font-medium text-right">p_good_without</th>
                                <th className="py-2 px-3 font-medium text-right">effect_toward_truth</th>
                                <th className="py-2 px-3 font-medium">action_without</th>
                                <th className="py-2 pl-3 font-medium text-right">would_have_been_correct</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono tabular-nums">
                              {outcome.error_attribution.counterfactual_sources.map((cf) => (
                                <tr key={cf.source}>
                                  <td className="py-2 pr-3 text-slate-900 dark:text-slate-100">{cf.source}</td>
                                  <td className="py-2 px-3 text-right text-slate-700 dark:text-slate-300">
                                    {cf.p_good_without.toFixed(4)}
                                  </td>
                                  <td
                                    className={`py-2 px-3 text-right font-semibold ${
                                      cf.effect_toward_truth < -0.03
                                        ? 'text-red-700 dark:text-red-400'
                                        : cf.effect_toward_truth > 0.03
                                          ? 'text-emerald-700 dark:text-emerald-400'
                                          : 'text-slate-600 dark:text-slate-400'
                                    }`}
                                  >
                                    {cf.effect_toward_truth >= 0 ? '+' : ''}
                                    {cf.effect_toward_truth.toFixed(4)}
                                  </td>
                                  <td className="py-2 px-3 text-slate-700 dark:text-slate-300">{cf.action_without}</td>
                                  <td className="py-2 pl-3 text-right text-slate-700 dark:text-slate-300">
                                    {String(cf.would_have_been_correct)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        <p className="mt-2 text-[11px] text-slate-500 dark:text-slate-400">
                          {outcome.error_attribution.note}
                        </p>
                      </div>
                    </div>
                  )}

                  {/* Learning Update */}
                  <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
                    <div className="flex flex-wrap items-baseline justify-between gap-2 text-xs">
                      <span className="font-semibold text-slate-900 dark:text-slate-100">
                        LEARNING UPDATE → model v{outcome.learning_update.new_model_version}
                      </span>
                      <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                        cal_a: {outcome.learning_update.calibration.a[0]} → {outcome.learning_update.calibration.a[1]} ·
                        cal_b: {outcome.learning_update.calibration.b[0]} → {outcome.learning_update.calibration.b[1]} ·
                        bias: {outcome.learning_update.bias[0]} → {outcome.learning_update.bias[1]}
                      </span>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-xs text-left border-collapse">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-mono">
                            <th className="py-2 pr-3 font-medium">source</th>
                            <th className="py-2 px-3 font-medium text-right">reliability_before</th>
                            <th className="py-2 px-3 font-medium text-right">reliability_after</th>
                            <th className="py-2 px-3 font-medium text-right">logloss_gain</th>
                            <th className="py-2 pl-3 font-medium text-right">effect_toward_truth</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono tabular-nums">
                          {Object.entries(outcome.learning_update.source_updates).map(([src, su]) => (
                            <tr key={src}>
                              <td className="py-2 pr-3 text-slate-900 dark:text-slate-100">{src}</td>
                              <td className="py-2 px-3 text-right text-slate-600 dark:text-slate-400">
                                {su.reliability_before ?? '—'}
                              </td>
                              <td className="py-2 px-3 text-right font-semibold text-slate-900 dark:text-slate-100">
                                {su.reliability_after}
                              </td>
                              <td className="py-2 px-3 text-right text-slate-700 dark:text-slate-300">
                                {su.logloss_gain >= 0 ? '+' : ''}
                                {su.logloss_gain}
                              </td>
                              <td className="py-2 pl-3 text-right text-slate-700 dark:text-slate-300">
                                {su.effect_toward_truth >= 0 ? '+' : ''}
                                {su.effect_toward_truth}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </motion.div>
        )}

        {tab === 'reasoning' && (
          <motion.div
            key="reasoning"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16 }}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Reasoning path ({filteredSteps.length} of {trace.reasoning_path.length} steps)
              </h3>
              <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
                {opTypes.map((op) => (
                  <button
                    key={op}
                    type="button"
                    onClick={() => setOpFilter(op)}
                    className={`px-2.5 py-1 text-[11px] font-mono font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                      opFilter === op
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                    }`}
                  >
                    {op}
                  </button>
                ))}
              </div>
            </div>

            <ol className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {filteredSteps.map((s) => (
                <li key={s.step} className="py-2.5 flex flex-wrap sm:flex-nowrap items-baseline gap-3 text-xs">
                  <span className="font-mono tabular-nums text-slate-400 dark:text-slate-500 w-7 shrink-0">
                    {String(s.step).padStart(2, '0')}
                  </span>
                  <span className="font-mono font-semibold text-teal-700 dark:text-teal-400 w-32 shrink-0">
                    {s.op}
                  </span>
                  <span className="font-mono text-slate-500 dark:text-slate-400 w-36 shrink-0 truncate">
                    {s.ref}
                  </span>
                  <span className="text-slate-800 dark:text-slate-200 flex-1 leading-relaxed">{s.text}</span>
                </li>
              ))}
            </ol>
          </motion.div>
        )}

        {tab === 'graph' && (
          <motion.div
            key="graph"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16 }}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5"
          >
            <EvidenceGraphView
              caseId={trace.case_id}
              nodes={trace.graph.nodes}
              edges={trace.graph.edges}
              mermaid={mermaid}
              source={graphSource}
            />
          </motion.div>
        )}

        {tab === 'raw' && (
          <motion.div
            key="raw"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -4 }}
            transition={{ duration: 0.16 }}
            className="space-y-5"
          >
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-800">
                <span className="text-xs font-mono text-slate-400">render_card(trace{outcome ? ', outcome' : ''})</span>
                <button
                  type="button"
                  onClick={() => downloadFile(`graph_${trace.case_id}.mmd`, mermaid, 'text/plain')}
                  className="inline-flex items-center gap-1.5 rounded-md bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-xs font-medium text-slate-200 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download .mmd</span>
                </button>
              </div>
              <pre className="text-xs font-mono leading-relaxed overflow-x-auto whitespace-pre">{card}</pre>
            </div>

            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-200 p-5">
              <div className="text-xs font-mono text-slate-400 pb-3 mb-3 border-b border-slate-800">
                Trace &amp; Outcome JSON ({trace.trace_id})
              </div>
              <pre className="text-[11px] font-mono leading-relaxed overflow-x-auto max-h-[480px]">
                {JSON.stringify({ trace, outcome }, null, 2)}
              </pre>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
