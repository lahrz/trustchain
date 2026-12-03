import React, { useEffect, useState } from 'react';
import { CheckCircle2, Play, RotateCcw, Save, XCircle } from 'lucide-react';
import { motion } from 'motion/react';
import { api } from '../api/client';
import type { Config, EngineMeta, SelfTestResult } from '../types/trustchain';

interface ConfigAndTestsViewProps {
  meta: EngineMeta;
  onMetaUpdated: (meta: EngineMeta) => void;
}

function validateConfigClient(c: Config): string | null {
  for (const [key, val] of Object.entries(c)) {
    if (typeof val !== 'number' || !Number.isFinite(val)) {
      return `Config.${key} must be a finite number.`;
    }
  }
  if (!(0 <= c.deny_thr && c.deny_thr < c.p_lo_floor && c.p_lo_floor <= c.approve_thr && c.approve_thr <= 1)) {
    return 'Thresholds must satisfy 0 <= deny_thr < p_lo_floor <= approve_thr <= 1.';
  }
  if (!(c.critical_conflict > 0 && c.critical_conflict <= 1)) {
    return 'critical_conflict must be in (0, 1].';
  }
  if (c.halflife_days <= 0) return 'halflife_days must be > 0.';
  if (c.z_interval <= 0) return 'z_interval must be > 0.';
  if (c.max_amount_auto < 0) return 'max_amount_auto must be >= 0.';
  if (!(c.default_reliability >= 0 && c.default_reliability <= 1)) return 'default_reliability must be in [0, 1].';
  if (c.missing_var < 0) return 'missing_var must be >= 0.';
  if (c.lr_weights < 0 || c.lr_calib < 0 || c.l2_to_prior < 0) {
    return 'Learning rates and regularization must be >= 0.';
  }
  if (!(c.attribution_trigger >= 0 && c.attribution_trigger <= 1)) {
    return 'attribution_trigger must be in [0, 1].';
  }
  return null;
}

export const ConfigAndTestsView: React.FC<ConfigAndTestsViewProps> = ({
  meta,
  onMetaUpdated,
}) => {
  const [cfg, setCfg] = useState<Config>({ ...meta.config });
  const [saving, setSaving] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [testResult, setTestResult] = useState<SelfTestResult | null>(null);
  const [runningTests, setRunningTests] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setCfg({ ...meta.config });
  }, [meta.config]);

  const activeEngineVer = meta.engine_version ?? meta.snapshot.version;

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const validationErr = validateConfigClient(cfg);
    if (validationErr) {
      setError(validationErr);
      setSavedNotice(null);
      return;
    }
    setSaving(true);
    setError(null);
    setSavedNotice(null);
    try {
      await api.updateConfig(cfg);
      const updated = await api.getMeta();
      onMetaUpdated(updated);
      setSavedNotice('Config validated and updated on TrustChainEngine.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update config');
    } finally {
      setSaving(false);
    }
  };

  const handleResetEngine = async () => {
    setError(null);
    try {
      const updated = await api.resetEngine(false);
      setCfg({ ...updated.config });
      onMetaUpdated(updated);
      setSavedNotice('Engine reset to initial priors and empty audit log.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset engine');
    }
  };

  const handleRunSelfTest = async () => {
    setRunningTests(true);
    setError(null);
    try {
      const res = await api.selftest();
      setTestResult(res);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Self-test failed');
    } finally {
      setRunningTests(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Live Unit Self-Tests */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Unit Self-Tests (TrustChainTests)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Execute the 16 Python <span className="font-mono">unittest</span> cases directly against <span className="font-mono">TrustChainEngine</span>.
            </p>
          </div>
          <button
            type="button"
            onClick={handleRunSelfTest}
            disabled={runningTests}
            className="inline-flex items-center gap-2 rounded-lg bg-teal-700 hover:bg-teal-800 px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{runningTests ? 'Running selftest...' : 'Run selftest'}</span>
          </button>
        </div>

        {testResult && (
          <motion.div
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            className="space-y-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
              <div className={`inline-flex items-center gap-1.5 font-semibold ${testResult.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-700 dark:text-red-400'}`}>
                {testResult.ok ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />}
                <span>
                  Ran {testResult.tests_run} tests · {testResult.ok ? 'OK' : `${testResult.failures} failures, ${testResult.errors} errors`}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 divide-y md:divide-y-0 divide-slate-100 dark:divide-slate-800 text-xs font-mono">
              {testResult.tests.map((t) => (
                <div
                  key={t.name}
                  className="py-2 border-b border-slate-100 dark:border-slate-800/70 flex items-center justify-between gap-3"
                >
                  <span className="text-slate-800 dark:text-slate-200 truncate">{t.name}</span>
                  <div className="flex items-center gap-3 shrink-0 tabular-nums">
                    <span className="text-slate-400">{t.duration_ms}ms</span>
                    <span className={t.status === 'ok' ? 'text-emerald-700 dark:text-emerald-400 font-semibold' : 'text-red-600 font-semibold'}>
                      {t.status}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </motion.div>
        )}
      </div>

      {/* Engine Configuration */}
      <form
        onSubmit={handleSaveConfig}
        className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Engine Configuration (Config) · Active Engine Model v{activeEngineVer}
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Adjust validated decision boundaries (0 ≤ deny_thr &lt; p_lo_floor ≤ approve_thr ≤ 1), uncertainty, and learning rates.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleResetEngine}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset Engine</span>
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 dark:bg-slate-100 px-4 py-2 text-xs font-semibold text-white dark:text-slate-900 hover:opacity-90 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" />
              <span>{saving ? 'Saving...' : 'Apply Config'}</span>
            </button>
          </div>
        </div>

        {savedNotice && <p className="text-xs text-teal-700 dark:text-teal-400 font-medium">{savedNotice}</p>}
        {error && <p className="text-xs text-red-600 dark:text-red-400 font-medium">{error}</p>}

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4 text-xs">
          {(Object.keys(cfg) as Array<keyof Config>).map((key) => (
            <div key={key}>
              <label className="block font-mono text-slate-600 dark:text-slate-400 mb-1">{key}</label>
              <input
                type="number"
                step="any"
                value={cfg[key]}
                onChange={(e) => setCfg((prev) => ({ ...prev, [key]: Number(e.target.value) }))}
                className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3 py-2 font-mono tabular-nums text-slate-900 dark:text-slate-100"
              />
            </div>
          ))}
        </div>
      </form>

      {/* Domain Feature Specs & Live SourceRegistry */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <div className="lg:col-span-7 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 pb-3 border-b border-slate-200 dark:border-slate-800">
            Domain Feature Specifications (SPECS)
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-mono">
                  <th className="py-2 pr-3 font-medium">name</th>
                  <th className="py-2 px-2 font-medium">kind</th>
                  <th className="py-2 px-2 font-medium text-right">tol</th>
                  <th className="py-2 px-2 font-medium">required</th>
                  <th className="py-2 pl-2 font-medium">description</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
                {Object.values(meta.specs).map((s) => (
                  <tr key={s.name}>
                    <td className="py-2 pr-3 font-mono font-semibold text-slate-900 dark:text-slate-100">{s.name}</td>
                    <td className="py-2 px-2 font-mono text-slate-600 dark:text-slate-400">{s.kind}</td>
                    <td className="py-2 px-2 font-mono text-right tabular-nums text-slate-600 dark:text-slate-400">
                      {s.kind === 'bool' ? `safe=${String(s.conservative)}` : `${s.tol} (${s.mode})`}
                    </td>
                    <td className="py-2 px-2 font-mono text-slate-600 dark:text-slate-400">
                      {s.required ? 'yes' : 'no'}
                    </td>
                    <td className="py-2 pl-2 text-slate-700 dark:text-slate-300">{s.description}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="lg:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 pb-3 border-b border-slate-200 dark:border-slate-800">
            Live SourceRegistry (Beta beliefs) &amp; Weights
          </h3>
          <div className="space-y-2.5 text-xs font-mono tabular-nums">
            {Object.entries(meta.snapshot.source_reliability).map(([src, rel]) => {
              const ab = meta.registry.ab[src];
              return (
                <div key={src} className="flex items-center justify-between gap-2 py-1 border-b border-slate-100 dark:border-slate-800/70">
                  <span className="text-slate-900 dark:text-slate-100">{src}</span>
                  <span className="text-slate-600 dark:text-slate-400">
                    rel={rel.toFixed(4)} {ab ? `(α=${ab[0].toFixed(2)}, β=${ab[1].toFixed(2)})` : ''}
                  </span>
                </div>
              );
            })}
          </div>
          <div className="pt-2 space-y-1.5 text-xs font-mono tabular-nums">
            <div className="text-slate-500 dark:text-slate-400">
              Current Model Weights (bias={meta.snapshot.bias}, cal_a={meta.snapshot.cal_a}, cal_b={meta.snapshot.cal_b})
            </div>
            <div className="grid grid-cols-2 gap-2">
              {Object.entries(meta.snapshot.weights).map(([k, v]) => (
                <div key={k} className="flex justify-between text-slate-800 dark:text-slate-200">
                  <span>{k}</span>
                  <span>{v.toFixed(3)}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
