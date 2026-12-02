import React, { useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Download,
  FileCheck2,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { api } from '../api/client';
import type { AuditEntry, EngineMeta, LogVerifyResult } from '../types/trustchain';

interface AuditLogViewProps {
  meta: EngineMeta;
  onMetaUpdated: (meta: EngineMeta) => void;
}

export const AuditLogView: React.FC<AuditLogViewProps> = ({ meta, onMetaUpdated }) => {
  const [tamperedEntries, setTamperedEntries] = useState<AuditEntry[] | null>(null);
  const [verifyRes, setVerifyRes] = useState<LogVerifyResult>(meta.log_verify);
  const [expandedSeq, setExpandedSeq] = useState<number | null>(null);
  const [jsonlInput, setJsonlInput] = useState('');
  const [externalVerify, setExternalVerify] = useState<LogVerifyResult | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const displayedEntries = tamperedEntries ?? meta.log_entries;

  const handleVerifyCurrent = async () => {
    setError(null);
    try {
      const res = await api.verifyLog({ entries: displayedEntries });
      setVerifyRes(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed');
    }
  };

  const handleSimulateTamper = async (seq: number) => {
    setError(null);
    const copy: AuditEntry[] = JSON.parse(JSON.stringify(meta.log_entries));
    if (!copy[seq]) return;
    copy[seq].payload = { ...copy[seq].payload, tampered: true };
    setTamperedEntries(copy);
    try {
      const res = await api.verifyLog({ entries: copy });
      setVerifyRes(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tamper verification failed');
    }
  };

  const handleRestore = async () => {
    setTamperedEntries(null);
    setError(null);
    try {
      const res = await api.verifyLog({ entries: meta.log_entries });
      setVerifyRes(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed');
    }
  };

  const handleVerifyExternal = async (text?: string) => {
    const content = text ?? jsonlInput;
    if (!content.trim()) return;
    setError(null);
    try {
      const res = await api.verifyLog({ jsonl_text: content });
      setExternalVerify(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to parse JSONL audit log');
    }
  };

  const handleUploadJsonl = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const txt = String(reader.result || '');
      setJsonlInput(txt);
      void handleVerifyExternal(txt);
    };
    reader.readAsText(file);
  };

  const handleExportState = async () => {
    setError(null);
    try {
      const { state, audit_log_jsonl } = await api.exportState();
      const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'engine_state.json';
      a.click();
      URL.revokeObjectURL(url);
      if (audit_log_jsonl) {
        setStatusMsg('Exported engine_state.json');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export state');
    }
  };

  const handleExportJsonl = async () => {
    setError(null);
    try {
      const { audit_log_jsonl } = await api.exportState();
      const blob = new Blob([audit_log_jsonl + '\n'], { type: 'application/x-ndjson' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'audit_log.jsonl';
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export audit log');
    }
  };

  const handleImportState = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}'));
        const updatedMeta = await api.importState(parsed);
        setTamperedEntries(null);
        setVerifyRes(updatedMeta.log_verify);
        onMetaUpdated(updatedMeta);
        setStatusMsg('Engine state loaded successfully');
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to import state JSON');
      }
    };
    reader.readAsText(file);
  };

  return (
    <div className="space-y-6">
      {/* Verification Status & Actions */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          {verifyRes.ok ? (
            <ShieldCheck className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0" />
          ) : (
            <ShieldAlert className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0" />
          )}
          <div>
            <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 font-mono">
              Audit chain verify: ok={String(verifyRes.ok)} ({verifyRes.message})
              {verifyRes.first_bad_seq !== null ? ` · first_bad_seq=${verifyRes.first_bad_seq}` : ''}
            </div>
            <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {displayedEntries.length} chained entries · GENESIS={ '0'.repeat(12) }…
              {tamperedEntries ? ' · SIMULATED TAMPER ACTIVE' : ''}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleVerifyCurrent}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 px-3.5 py-2 text-xs font-medium text-white whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileCheck2 className="w-3.5 h-3.5" />
            <span>Verify Chain</span>
          </button>
          {tamperedEntries && (
            <button
              type="button"
              onClick={handleRestore}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Restore Clean Log</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleExportJsonl}
            disabled={meta.log_entries.length === 0}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-40"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export .jsonl</span>
          </button>
          <button
            type="button"
            onClick={handleExportState}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Save State</span>
          </button>
          <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            <span>Load State</span>
            <input type="file" accept=".json" onChange={handleImportState} className="hidden" />
          </label>
        </div>
      </div>

      {statusMsg && <p className="text-xs text-teal-700 dark:text-teal-400">{statusMsg}</p>}
      {error && <p className="text-xs text-red-600 dark:text-red-400">{error}</p>}

      {/* Hash-Chained Ledger */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Hash-Chained Audit Entries
          </h3>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Click &ldquo;Tamper&rdquo; on any entry to verify SHA-256 chain detection.
          </span>
        </div>

        {displayedEntries.length === 0 ? (
          <p className="py-6 text-xs text-slate-500 dark:text-slate-400">
            No audit log entries recorded yet. Evaluate a decision or run DEMO-001 in the Decision Workbench.
          </p>
        ) : (
          <div className="divide-y divide-slate-100 dark:divide-slate-800/70">
            {displayedEntries.map((entry) => {
              const isBad = verifyRes.first_bad_seq === entry.seq;
              const expanded = expandedSeq === entry.seq;
              return (
                <div key={entry.seq} className={`py-3 ${isBad ? 'bg-red-50/70 dark:bg-red-950/20 -mx-3 px-3 rounded-lg' : ''}`}>
                  <div className="flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
                    <div className="flex flex-wrap items-center gap-3 min-w-0">
                      <button
                        type="button"
                        onClick={() => setExpandedSeq(expanded ? null : entry.seq)}
                        className="inline-flex items-center gap-1 font-semibold text-slate-900 dark:text-slate-100 cursor-pointer"
                      >
                        {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                        <span className="tabular-nums">seq={entry.seq}</span>
                      </button>
                      <span className="font-semibold text-teal-700 dark:text-teal-400">{entry.type}</span>
                      <span className="text-slate-500 dark:text-slate-400 tabular-nums">{entry.ts}</span>
                      <span className="text-slate-500 dark:text-slate-400 truncate max-w-[220px]">
                        hash={entry.hash.slice(0, 14)}…
                      </span>
                    </div>

                    <button
                      type="button"
                      onClick={() => handleSimulateTamper(entry.seq)}
                      className="rounded-md border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-[11px] font-sans font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      Simulate Tamper
                    </button>
                  </div>

                  {expanded && (
                    <div className="mt-3 rounded-lg bg-slate-950 text-slate-200 p-3 text-[11px] font-mono overflow-x-auto">
                      <div className="text-slate-400 mb-2">
                        prev_hash: {entry.prev_hash}
                        <br />
                        hash: {entry.hash}
                      </div>
                      <pre className="max-h-72 overflow-y-auto">{JSON.stringify(entry.payload, null, 2)}</pre>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* External Audit Log Verifier (cmd_verify) */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Verify Saved Audit Log File (verify FILE)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Upload a saved <span className="font-mono">.jsonl</span> audit log or paste lines below to run <span className="font-mono">AuditLog.verify_entries()</span>.
            </p>
          </div>
          <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 cursor-pointer">
            <Upload className="w-3.5 h-3.5" />
            <span>Upload .jsonl</span>
            <input type="file" accept=".jsonl,.json,.txt" onChange={handleUploadJsonl} className="hidden" />
          </label>
        </div>

        <textarea
          rows={4}
          value={jsonlInput}
          onChange={(e) => setJsonlInput(e.target.value)}
          placeholder="Paste JSONL audit log entries here..."
          className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-3 text-xs font-mono text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500"
        />

        <div className="flex flex-wrap items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => handleVerifyExternal()}
            disabled={!jsonlInput.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 px-4 py-2 text-xs font-semibold text-white dark:text-slate-900 hover:opacity-90 cursor-pointer disabled:opacity-40"
          >
            <FileCheck2 className="w-3.5 h-3.5" />
            <span>Verify JSONL</span>
          </button>

          {externalVerify && (
            <div
              className={`text-xs font-mono font-semibold ${
                externalVerify.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'
              }`}
            >
              entries={externalVerify.entries_count} ok={String(externalVerify.ok)} first_bad_seq=
              {String(externalVerify.first_bad_seq)} ({externalVerify.message})
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
