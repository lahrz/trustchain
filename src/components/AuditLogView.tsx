import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Archive,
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
import type { AuditEntry, EngineMeta, LogVerifyResult, RestoreReport } from '../types/trustchain';

interface AuditLogViewProps {
  meta: EngineMeta;
  onMetaUpdated: (meta: EngineMeta) => void;
}

export const AuditLogView: React.FC<AuditLogViewProps> = ({ meta, onMetaUpdated }) => {
  const [tamperedEntries, setTamperedEntries] = useState<AuditEntry[] | null>(null);
  const [tamperedJsonlLines, setTamperedJsonlLines] = useState<string[] | null>(null);
  const [verifyRes, setVerifyRes] = useState<LogVerifyResult>(meta.log_verify);
  const [expandedSeq, setExpandedSeq] = useState<number | null>(null);
  const [jsonlInput, setJsonlInput] = useState('');
  const [externalVerify, setExternalVerify] = useState<LogVerifyResult | null>(null);
  const [restoreReport, setRestoreReport] = useState<RestoreReport | null>(meta.restore_report ?? null);

  const [pairedStateJson, setPairedStateJson] = useState<Record<string, unknown> | null>(null);
  const [pairedStateName, setPairedStateName] = useState<string>('');
  const [pairedJsonlText, setPairedJsonlText] = useState<string>('');
  const [pairedJsonlName, setPairedJsonlName] = useState<string>('');
  const [importingPaired, setImportingPaired] = useState(false);

  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!tamperedEntries) {
      setVerifyRes(meta.log_verify);
    }
  }, [meta.log_verify, tamperedEntries]);

  useEffect(() => {
    setRestoreReport(meta.restore_report ?? null);
  }, [meta.restore_report]);

  const displayedEntries = tamperedEntries ?? meta.log_entries;

  const triggerDownload = (content: string, filename: string, mimeType: string) => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleVerifyCurrent = async () => {
    setError(null);
    try {
      const payload = tamperedJsonlLines
        ? { jsonl_text: tamperedJsonlLines.join('\n') }
        : meta.log_jsonl_lines
          ? { jsonl_text: meta.log_jsonl_lines.join('\n') }
          : { entries: displayedEntries };
      const res = await api.verifyLog(payload);
      setVerifyRes(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed');
    }
  };

  const handleSimulateTamper = async (seq: number) => {
    setError(null);
    const copy: AuditEntry[] = JSON.parse(JSON.stringify(meta.log_entries));
    const idx = copy.findIndex((entry) => entry.seq === seq);
    if (idx < 0) return;
    copy[idx].payload = { ...copy[idx].payload, tampered: true };
    setTamperedEntries(copy);

    let payload: { entries?: AuditEntry[]; jsonl_text?: string };
    if (meta.log_jsonl_lines && meta.log_jsonl_lines.length === copy.length) {
      const lines = [...meta.log_jsonl_lines];
      lines[idx] = JSON.stringify(copy[idx]);
      setTamperedJsonlLines(lines);
      payload = { jsonl_text: lines.join('\n') };
    } else {
      setTamperedJsonlLines(null);
      payload = { entries: copy };
    }

    try {
      const res = await api.verifyLog(payload);
      setVerifyRes(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Tamper verification failed');
    }
  };

  const handleRestoreClean = async () => {
    setTamperedEntries(null);
    setTamperedJsonlLines(null);
    setVerifyRes(meta.log_verify);
    setError(null);
    try {
      const payload = meta.log_jsonl_lines
        ? { jsonl_text: meta.log_jsonl_lines.join('\n') }
        : {};
      const res = await api.verifyLog(payload);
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
      setExternalVerify(null);
      setError(err instanceof Error ? err.message : 'Failed to parse JSONL audit log');
    }
  };

  const handleUploadJsonl = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const txt = String(reader.result || '');
      setJsonlInput(txt);
      void handleVerifyExternal(txt);
    };
    reader.readAsText(file);
  };

  const handleExportCompleteBackup = async () => {
    setError(null);
    setStatusMsg(null);
    try {
      const { complete_backup } = await api.exportState();
      triggerDownload(
        JSON.stringify(complete_backup, null, 2),
        'trustchain_complete_backup.json',
        'application/json'
      );
      setStatusMsg(
        `Exported complete backup (trustchain.backup.v1 · Model v${complete_backup.authoritative_engine_version} · ${complete_backup.audit_entries_count} verified audit entries).`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export complete backup');
    }
  };

  const handleExportState = async () => {
    setError(null);
    setStatusMsg(null);
    try {
      const { state } = await api.exportState();
      triggerDownload(JSON.stringify(state, null, 2), 'engine_state.json', 'application/json');
      setStatusMsg(
        'Exported engine_state.json (weights, traces, and outcomes only — export .jsonl or Complete Backup for audit log entries).'
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export state');
    }
  };

  const handleExportJsonl = async () => {
    setError(null);
    setStatusMsg(null);
    try {
      const { audit_log_jsonl } = await api.exportState();
      triggerDownload(audit_log_jsonl + (audit_log_jsonl ? '\n' : ''), 'audit_log.jsonl', 'application/x-ndjson');
      setStatusMsg('Exported standalone hash-chained audit_log.jsonl.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export audit log');
    }
  };

  const executeImport = async (parsedState: Record<string, unknown>, jsonlText?: string | null) => {
    setError(null);
    setStatusMsg(null);
    const updatedMeta = await api.importState(parsedState, jsonlText);
    setTamperedEntries(null);
    setTamperedJsonlLines(null);
    setVerifyRes(updatedMeta.log_verify);
    setRestoreReport(updatedMeta.restore_report ?? null);
    onMetaUpdated(updatedMeta);
    const rep = updatedMeta.restore_report;
    if (rep?.mode === 'COMPLETE_BACKUP') {
      setStatusMsg(
        `Complete restore verified: Model v${rep.restored_engine_version}, ${rep.traces_restored} traces, ${rep.audit_entries_count} chained audit entries.`
      );
    } else if (rep?.mode === 'PARTIAL_ENGINE_STATE_ONLY') {
      setStatusMsg(
        `Partial restore applied: Model v${rep.restored_engine_version} engine state loaded without audit entries.`
      );
    } else {
      setStatusMsg('Engine state loaded successfully.');
    }
  };

  const handleImportState = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}')) as Record<string, unknown>;
        await executeImport(parsed);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to import state/backup JSON');
      }
    };
    reader.readAsText(file);
  };

  const handleSelectPairedState = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result || '{}')) as Record<string, unknown>;
        setPairedStateJson(parsed);
        setPairedStateName(file.name);
        setError(null);
      } catch {
        setError(`Invalid JSON file: ${file.name}`);
      }
    };
    reader.readAsText(file);
  };

  const handleSelectPairedJsonl = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      setPairedJsonlText(String(reader.result || ''));
      setPairedJsonlName(file.name);
      setError(null);
    };
    reader.readAsText(file);
  };

  const handlePairedRestore = async () => {
    if (!pairedStateJson) return;
    setImportingPaired(true);
    try {
      await executeImport(pairedStateJson, pairedJsonlText.trim() || null);
      setPairedStateJson(null);
      setPairedStateName('');
      setPairedJsonlText('');
      setPairedJsonlName('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Paired backup restoration failed');
    } finally {
      setImportingPaired(false);
    }
  };

  const historicalVersionEntries = restoreReport
    ? Object.entries(restoreReport.historical_trace_versions)
    : [];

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
              {displayedEntries.length} chained entries · GENESIS={'0'.repeat(12)}…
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
              onClick={handleRestoreClean}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Restore Clean Log</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleExportCompleteBackup}
            className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 px-3 py-2 text-xs font-semibold text-white dark:text-slate-900 hover:opacity-90 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Archive className="w-3.5 h-3.5" />
            <span>Complete Backup</span>
          </button>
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
          <label
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
            title="Load Complete Backup or Engine-State JSON"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Load State</span>
            <input
              type="file"
              accept=".json"
              onChange={handleImportState}
              className="hidden"
            />
          </label>
        </div>
      </div>

      {statusMsg && <p className="text-xs text-teal-700 dark:text-teal-400 font-medium">{statusMsg}</p>}
      {error && (
        <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-3.5 text-xs text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Restore Report (shown after backup/state import) */}
      {restoreReport && (
        <div
          className={`rounded-xl border p-4 space-y-2 text-xs ${
            restoreReport.mode === 'COMPLETE_BACKUP'
              ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/20 text-emerald-900 dark:text-emerald-200'
              : 'border-amber-200 dark:border-amber-900/60 bg-amber-50/70 dark:bg-amber-950/20 text-amber-900 dark:text-amber-200'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 font-mono font-semibold">
            <span className="inline-flex items-center gap-1.5">
              {restoreReport.mode === 'COMPLETE_BACKUP' ? (
                <ShieldCheck className="w-4 h-4 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              )}
              <span>restore_mode={restoreReport.mode}</span>
            </span>
            <span className="tabular-nums">
              engine_v={restoreReport.restored_engine_version} · traces={restoreReport.traces_restored} · outcomes=
              {restoreReport.outcomes_restored} · audit_entries={restoreReport.audit_entries_count} (verified=
              {String(restoreReport.audit_log_verified)})
            </span>
          </div>
          {restoreReport.warnings.map((w, idx) => (
            <p key={idx} className="leading-relaxed">
              {w}
            </p>
          ))}
          {historicalVersionEntries.length > 0 && (
            <div className="font-mono text-[11px] opacity-90">
              historical_trace_versions:{' '}
              {historicalVersionEntries.map(([cid, ver]) => `${cid}=v${ver}`).join(', ')}
            </div>
          )}
        </div>
      )}

      {/* Backup Architecture & Paired Restoration Panel */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Backup &amp; Paired State Restoration
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              <strong>Complete Backup</strong> exports weights, traces, outcomes, and the verified SHA-256 audit log together.{' '}
              <strong>Save State</strong> exports <span className="font-mono">engine_state.json</span> only; pair it with{' '}
              <span className="font-mono">audit_log.jsonl</span> below if restoring from separate files.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end text-xs">
          <div>
            <div className="font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              1. Engine State / Complete Backup (.json)
            </div>
            <label className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800/80">
              <span className="font-mono truncate text-slate-700 dark:text-slate-200">
                {pairedStateName || 'Choose .json file...'}
              </span>
              <Upload className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <input
                type="file"
                accept=".json"
                onChange={handleSelectPairedState}
                className="hidden"
              />
            </label>
          </div>

          <div>
            <div className="font-medium text-slate-700 dark:text-slate-300 mb-1.5">
              2. Optional Audit Log (.jsonl)
            </div>
            <label className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 cursor-pointer hover:bg-slate-100 dark:hover:bg-slate-800/80">
              <span className="font-mono truncate text-slate-700 dark:text-slate-200">
                {pairedJsonlName || 'Optional .jsonl ledger...'}
              </span>
              <Upload className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              <input
                type="file"
                accept=".jsonl,.txt"
                onChange={handleSelectPairedJsonl}
                className="hidden"
              />
            </label>
          </div>

          <button
            type="button"
            disabled={!pairedStateJson || importingPaired}
            onClick={handlePairedRestore}
            className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-teal-700 hover:bg-teal-800 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap cursor-pointer disabled:opacity-40"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{importingPaired ? 'Verifying & Restoring...' : 'Validate & Restore Selected Files'}</span>
          </button>
        </div>
      </div>

      {/* Hash-Chained Ledger */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Hash-Chained Audit Entries
          </h3>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Click &ldquo;Simulate Tamper&rdquo; on any entry to verify SHA-256 chain detection.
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
