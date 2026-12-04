import React, { useState } from 'react';
import { FileCheck2, Layers, ShieldCheck, SlidersHorizontal } from 'lucide-react';
import type { EngineMeta } from '../types/trustchain';
import { AuditLogView } from './AuditLogView';
import { ConfigAndTestsView } from './ConfigAndTestsView';

interface AuditAndGovernanceViewProps {
  meta: EngineMeta;
  onMetaUpdated: (meta: EngineMeta) => void;
  onSelectCaseId?: (caseId: string) => void;
}

export const AuditAndGovernanceView: React.FC<AuditAndGovernanceViewProps> = ({
  meta,
  onMetaUpdated,
  onSelectCaseId,
}) => {
  const [subTab, setSubTab] = useState<'registry' | 'audit' | 'config'>('registry');

  const registry = meta.model_registry ?? [];
  const scope = meta.dashboard?.evidence_integrity_scope;

  return (
    <div className="space-y-6">
      {/* Segmented Sub-Navigation */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 overflow-x-auto">
          <button
            type="button"
            onClick={() => setSubTab('registry')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              subTab === 'registry'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Model Governance Registry ({registry.length || 1})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('audit')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              subTab === 'audit'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <FileCheck2 className="w-3.5 h-3.5" />
            <span>Audit Chain &amp; Backups ({meta.log_entries.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab('config')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              subTab === 'config'
                ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span>Config &amp; Self-Tests</span>
          </button>
        </div>

        <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
          Authoritative Engine: Model v{meta.engine_version ?? meta.snapshot.version} · audit_verify={String(meta.log_verify.ok)}
        </div>
      </div>

      {subTab === 'registry' && (
        <div className="space-y-6">
          {/* Model Registry Version Ledger */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Model Version Governance Registry
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Every online weight, calibration, and source-reliability update increments an immutable model snapshot while historical traces preserve their deciding version.
                </p>
              </div>
              <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                Active: Model v{meta.engine_version ?? meta.snapshot.version}
              </span>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-mono">
                    <th className="py-2 pr-3 font-medium">version</th>
                    <th className="py-2 px-2 font-medium">update trigger / reason</th>
                    <th className="py-2 px-2 font-medium">calibrator (a, b) &amp; bias</th>
                    <th className="py-2 px-2 font-medium text-right">traces</th>
                    <th className="py-2 pl-2 font-medium text-right">status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono tabular-nums">
                  {registry.map((entry) => (
                    <tr key={entry.version}>
                      <td className="py-2.5 pr-3 font-semibold text-slate-900 dark:text-slate-100">
                        Model v{entry.version}
                        <div className="font-sans font-normal text-[11px] text-slate-500 dark:text-slate-400">
                          {entry.created_at.slice(0, 19).replace('T', ' ')}
                        </div>
                      </td>
                      <td className="py-2.5 px-2 font-sans text-slate-800 dark:text-slate-200">
                        <div>{entry.update_reason}</div>
                        {entry.trigger_case_id && (
                          <button
                            type="button"
                            onClick={() => onSelectCaseId?.(entry.trigger_case_id!)}
                            className="font-mono text-[11px] text-teal-700 dark:text-teal-400 hover:underline mt-0.5 cursor-pointer"
                          >
                            trigger: {entry.trigger_case_id} ({entry.trigger_outcome})
                          </button>
                        )}
                      </td>
                      <td className="py-2.5 px-2 text-slate-600 dark:text-slate-400">
                        a={entry.cal_a.toFixed(3)} · b={entry.cal_b.toFixed(3)} · bias={entry.bias.toFixed(3)}
                      </td>
                      <td className="py-2.5 px-2 text-right text-slate-700 dark:text-slate-300">
                        {entry.compatible_trace_count}
                      </td>
                      <td
                        className={`py-2.5 pl-2 text-right font-semibold ${
                          entry.is_active ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {entry.is_active ? 'ACTIVE' : 'HISTORICAL'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Evidence Integrity Scope & Guarantees Card */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
            <div className="flex items-center gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
              <ShieldCheck className="w-4 h-4 text-teal-700 dark:text-teal-400" />
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Verification Boundaries &amp; Evidence Integrity Scope
              </h3>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">SHA-256 Ledger Integrity</div>
                <p className="text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
                  {scope?.hash_chain ||
                    'Hash-linked JSONL records detect tampering locally and reject corrupted backups on import.'}
                </p>
              </div>
              <div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">Deterministic Replay Guarantee</div>
                <p className="text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
                  {scope?.replay_determinism ||
                    'Each trace embeds exact config & model_snapshot weights so historical evaluations recompute identically.'}
                </p>
              </div>
              <div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">Source Authenticity Boundary</div>
                <p className="text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
                  {scope?.source_authenticity_limit ||
                    'Source reliability tracks empirical calibration, whereas cryptographic attestation of external API feeds requires upstream PKI signatures.'}
                </p>
              </div>
              <div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">Persistence Scope</div>
                <p className="text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
                  {scope?.storage_limit ||
                    'Atomic local JSON/JSONL persistence suited for single-node demos; ready for append-only WORM or PostgreSQL adapters.'}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {subTab === 'audit' && <AuditLogView meta={meta} onMetaUpdated={onMetaUpdated} />}

      {subTab === 'config' && <ConfigAndTestsView meta={meta} onMetaUpdated={onMetaUpdated} />}
    </div>
  );
};
