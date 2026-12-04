import React, { useEffect, useState } from 'react';
import { ArrowLeftRight, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { api } from '../api/client';
import type { CaseComparison, CaseSummary } from '../types/trustchain';

interface TraceCompareModalProps {
  open: boolean;
  cases: CaseSummary[];
  initialCaseA?: string;
  initialCaseB?: string;
  onClose: () => void;
}

export const TraceCompareModal: React.FC<TraceCompareModalProps> = ({
  open,
  cases,
  initialCaseA,
  initialCaseB,
  onClose,
}) => {
  const [caseA, setCaseA] = useState(initialCaseA || cases[0]?.case_id || '');
  const [caseB, setCaseB] = useState(initialCaseB || cases[1]?.case_id || cases[0]?.case_id || '');
  const [data, setData] = useState<CaseComparison | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const defA = initialCaseA && cases.some((c) => c.case_id === initialCaseA) ? initialCaseA : cases[0]?.case_id || '';
    const defB =
      initialCaseB && cases.some((c) => c.case_id === initialCaseB)
        ? initialCaseB
        : cases.find((c) => c.case_id !== defA)?.case_id || defA;
    setCaseA(defA);
    setCaseB(defB);
  }, [open, cases, initialCaseA, initialCaseB]);

  useEffect(() => {
    if (!open || !caseA || !caseB) return;
    let active = true;
    setLoading(true);
    setError(null);
    api
      .compareCases(caseA, caseB)
      .then((res) => {
        if (active) setData(res);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : 'Comparison failed');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, caseA, caseB]);

  if (!open) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-[2px] flex items-center justify-center p-4"
        onClick={onClose}
      >
        <motion.div
          initial={{ opacity: 0, y: 12, scale: 0.98 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 12, scale: 0.98 }}
          transition={{ duration: 0.16 }}
          onClick={(e) => e.stopPropagation()}
          role="dialog"
          aria-modal="true"
          aria-labelledby="compare-modal-title"
          className="w-full max-w-5xl max-h-[88vh] overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5 shadow-2xl"
        >
          <div className="flex items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <ArrowLeftRight className="w-4 h-4 text-teal-700 dark:text-teal-400" />
              <h2 id="compare-modal-title" className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Side-by-Side Decision Trace Comparison
              </h2>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close trace comparison"
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">Trace A (Baseline)</label>
              <select
                value={caseA}
                onChange={(e) => setCaseA(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-mono text-slate-900 dark:text-slate-100"
              >
                {cases.map((c) => (
                  <option key={c.case_id} value={c.case_id}>
                    {c.case_id} · {c.action} (p={c.p_good.toFixed(3)}, v{c.model_version})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-medium text-slate-600 dark:text-slate-400 mb-1">Trace B (Comparison)</label>
              <select
                value={caseB}
                onChange={(e) => setCaseB(e.target.value)}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-mono text-slate-900 dark:text-slate-100"
              >
                {cases.map((c) => (
                  <option key={c.case_id} value={c.case_id}>
                    {c.case_id} · {c.action} (p={c.p_good.toFixed(3)}, v{c.model_version})
                  </option>
                ))}
              </select>
            </div>
          </div>

          {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}

          {loading ? (
            <div className="py-10 text-center text-xs text-slate-500">Comparing decision traces...</div>
          ) : (
            data && (
              <div className="space-y-5">
                {/* Summary Header Comparison */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs font-mono tabular-nums">
                  {[
                    { title: `Case A · ${data.case_a.case_id}`, side: data.case_a },
                    { title: `Case B · ${data.case_b.case_id}`, side: data.case_b },
                  ].map(({ title, side }) => (
                    <div
                      key={title}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 p-3.5 space-y-1.5"
                    >
                      <div className="font-sans font-semibold text-slate-900 dark:text-slate-100">{title}</div>
                      <div>
                        Stage 1: <strong>{side.model_action}</strong> → Stage 2: <strong>{side.action}</strong>
                      </div>
                      <div className="text-slate-600 dark:text-slate-400">decided_by: {side.decided_by}</div>
                      <div>
                        p(good): <strong>{side.p_good.toFixed(4)}</strong> [{side.p_good_interval_80[0].toFixed(3)},{' '}
                        {side.p_good_interval_80[1].toFixed(3)}]
                      </div>
                      <div className="text-slate-600 dark:text-slate-400">
                        completeness {(side.data_completeness * 100).toFixed(0)}% · conflicts {side.conflicts_count} · missing{' '}
                        {side.missing_count} · Model v{side.model_version}
                      </div>
                    </div>
                  ))}

                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 p-3.5 flex flex-col justify-center space-y-1">
                    <div className="font-sans font-semibold text-slate-900 dark:text-slate-100">Net Probability Shift (B − A)</div>
                    <div
                      className={`text-xl font-bold ${
                        data.p_good_delta >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'
                      }`}
                    >
                      {data.p_good_delta >= 0 ? '+' : ''}
                      {data.p_good_delta.toFixed(4)}
                    </div>
                    <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">
                      Highlights resolved evidence &amp; log-odds shifts across both cases.
                    </div>
                  </div>
                </div>

                {/* Feature Contribution Diff Table */}
                <div className="overflow-x-auto">
                  <table className="w-full text-xs text-left border-collapse font-mono tabular-nums">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                        <th className="py-2 pr-3 font-medium">feature</th>
                        <th className="py-2 px-2 font-medium text-right">{data.case_a.case_id} value</th>
                        <th className="py-2 px-2 font-medium text-right">{data.case_b.case_id} value</th>
                        <th className="py-2 px-2 font-medium text-right">logit A</th>
                        <th className="py-2 px-2 font-medium text-right">logit B</th>
                        <th className="py-2 pl-2 font-medium text-right">delta (B − A)</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                      {data.feature_diffs.map((row) => (
                        <tr key={row.feature}>
                          <td className="py-2 pr-3 font-semibold text-slate-900 dark:text-slate-100">{row.feature}</td>
                          <td className="py-2 px-2 text-right text-slate-700 dark:text-slate-300">
                            {row.value_a !== null ? String(row.value_a) : 'missing'}
                          </td>
                          <td className="py-2 px-2 text-right text-slate-700 dark:text-slate-300">
                            {row.value_b !== null ? String(row.value_b) : 'missing'}
                          </td>
                          <td className="py-2 px-2 text-right text-slate-600 dark:text-slate-400">
                            {row.contrib_a !== null ? row.contrib_a.toFixed(3) : '—'}
                          </td>
                          <td className="py-2 px-2 text-right text-slate-600 dark:text-slate-400">
                            {row.contrib_b !== null ? row.contrib_b.toFixed(3) : '—'}
                          </td>
                          <td
                            className={`py-2 pl-2 text-right font-semibold ${
                              row.contrib_delta > 0.001
                                ? 'text-emerald-700 dark:text-emerald-400'
                                : row.contrib_delta < -0.001
                                  ? 'text-red-700 dark:text-red-400'
                                  : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {row.contrib_delta >= 0 ? '+' : ''}
                            {row.contrib_delta.toFixed(4)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )
          )}
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
};
