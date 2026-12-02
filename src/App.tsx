import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  FileCheck2,
  FlaskConical,
  Menu,
  Moon,
  Play,
  SlidersHorizontal,
  Sun,
  X,
} from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { api } from './api/client';
import { AuditLogView } from './components/AuditLogView';
import { ConfigAndTestsView } from './components/ConfigAndTestsView';
import { DecisionWorkbench } from './components/DecisionWorkbench';
import { OfflineIndicator, PWAInstallButton } from './components/PWAControls';
import { SimulationView } from './components/SimulationView';
import { useTheme } from './hooks/usePWA';
import type { CaseBundle, EngineMeta, SimulationResult } from './types/trustchain';

type WorkspaceTab = 'decisions' | 'simulation' | 'audit' | 'config';

const PIPELINE_STEPS = [
  'evidence',
  'provenance',
  'conflict detection',
  'reasoning path',
  'uncertainty',
  'policy constraints',
  'decision',
  '(later) outcome',
  'error attribution',
  'learning (source reliability, model weights, confidence calibration)',
];

const NAV_ITEMS: Array<{ id: WorkspaceTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'decisions', label: 'Decisions', icon: Activity },
  { id: 'simulation', label: 'Simulation', icon: FlaskConical },
  { id: 'audit', label: 'Audit Log', icon: FileCheck2 },
  { id: 'config', label: 'Config & Tests', icon: SlidersHorizontal },
];

export default function App() {
  const { theme, toggleTheme } = useTheme();
  const [tab, setTab] = useState<WorkspaceTab>('decisions');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [meta, setMeta] = useState<EngineMeta | null>(null);
  const [activeBundle, setActiveBundle] = useState<CaseBundle | null>(null);
  const [simResult, setSimResult] = useState<SimulationResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [runningDemo, setRunningDemo] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshMeta = useCallback(async () => {
    const m = await api.getMeta();
    setMeta(m);
    try {
      localStorage.setItem('trustchain-cached-meta', JSON.stringify(m));
    } catch {
      // ignore storage limits
    }
    return m;
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const m = await refreshMeta();
        if (!active) return;
        if (m.cases.length > 0) {
          const latest = await api.getCase(m.cases[0].case_id);
          if (active) setActiveBundle(latest);
        }
      } catch (err) {
        try {
          const cached = localStorage.getItem('trustchain-cached-meta');
          if (cached && active) {
            setMeta(JSON.parse(cached) as EngineMeta);
          }
        } catch {
          // ignore
        }
        if (active) {
          setError(err instanceof Error ? err.message : 'Unable to connect to TrustChain engine');
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [refreshMeta]);

  const handleCaseUpdate = (bundle: CaseBundle) => {
    setActiveBundle(bundle);
    setMeta((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        snapshot: bundle.snapshot ?? prev.snapshot,
        registry: bundle.registry ?? prev.registry,
        cases: bundle.cases ?? prev.cases,
        metrics: bundle.metrics ?? prev.metrics,
        log_entries: bundle.log_entries ?? prev.log_entries,
        log_verify: bundle.log_verify ?? prev.log_verify,
      };
    });
  };

  const handleSelectCaseId = async (caseId: string) => {
    try {
      const b = await api.getCase(caseId);
      setActiveBundle(b);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load case');
    }
  };

  const handleQuickDemo = async () => {
    setRunningDemo(true);
    setError(null);
    try {
      const b = await api.runDemoCase('DEMO-001');
      handleCaseUpdate(b);
      setTab('decisions');
      setMobileNavOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to run DEMO-001');
    } finally {
      setRunningDemo(false);
    }
  };

  const switchTab = (next: WorkspaceTab) => {
    setTab(next);
    setMobileNavOpen(false);
  };

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-[#090D16] text-slate-900 dark:text-slate-100">
        {/* Top Bar (strict 3-zone contract) */}
        <header className="sticky top-0 z-30 h-14 border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-[#0D1321]/95 backdrop-blur-sm px-4 lg:px-6 flex items-center justify-between gap-8">
          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden p-2 -ml-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>
            <a
              href="#top"
              onClick={(e) => {
                e.preventDefault();
                switchTab('decisions');
              }}
              className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0"
            >
              TrustChain AI
            </a>
          </div>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
            {NAV_ITEMS.map((item) => {
              const active = tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => switchTab(item.id)}
                  className={`relative py-1 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'text-slate-900 dark:text-slate-100'
                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {item.label}
                  {active && (
                    <motion.span
                      layoutId="topbar-underline"
                      transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
                      className="absolute left-0 right-0 -bottom-[17px] h-0.5 bg-teal-600 dark:bg-teal-400"
                    />
                  )}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={handleQuickDemo}
              disabled={runningDemo}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 dark:bg-slate-100 px-4 py-2 text-xs font-semibold text-white dark:text-slate-900 hover:opacity-90 transition-opacity whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
            >
              <Play className="w-3.5 h-3.5" />
              <span>{runningDemo ? 'Running...' : 'Run Demo'}</span>
            </button>
          </div>
        </header>

        {/* Main Workspace: Sidebar + Content */}
        <div className="flex-1 flex max-w-[1440px] w-full mx-auto">
          {/* Desktop Sidebar */}
          <aside className="hidden lg:flex w-64 shrink-0 flex-col justify-between border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-[#0D1321] p-5">
            <div className="space-y-6">
              <div className="space-y-1.5">
                <p className="text-xs font-medium text-slate-900 dark:text-slate-100">
                  TrustChain AI - a self-auditing AI decision engine.
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  Domain used for the reference implementation: small-business loan approval.
                </p>
              </div>

              <div className="space-y-1 pt-2 border-t border-slate-200 dark:border-slate-800">
                {NAV_ITEMS.map((item) => {
                  const Icon = item.icon;
                  const active = tab === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => switchTab(item.id)}
                      className={`w-full flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-xs font-medium transition-colors whitespace-nowrap cursor-pointer ${
                        active
                          ? 'bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300'
                          : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/60 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>

              {meta && (
                <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                  <div className="font-medium text-slate-700 dark:text-slate-300">Engine State</div>
                  <div className="flex justify-between font-mono tabular-nums text-slate-600 dark:text-slate-400">
                    <span>model_version</span>
                    <span className="text-slate-900 dark:text-slate-100">v{meta.snapshot.version}</span>
                  </div>
                  <div className="flex justify-between font-mono tabular-nums text-slate-600 dark:text-slate-400">
                    <span>audited_cases</span>
                    <span className="text-slate-900 dark:text-slate-100">{meta.cases.length}</span>
                  </div>
                  <div className="flex justify-between font-mono tabular-nums text-slate-600 dark:text-slate-400">
                    <span>audit_entries</span>
                    <span className="text-slate-900 dark:text-slate-100">{meta.log_entries.length}</span>
                  </div>
                  <div className="flex justify-between font-mono tabular-nums text-slate-600 dark:text-slate-400">
                    <span>chain_verify</span>
                    <span className={meta.log_verify.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600'}>
                      {String(meta.log_verify.ok)}
                    </span>
                  </div>
                </div>
              )}
            </div>

            <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
              <button
                type="button"
                onClick={toggleTheme}
                className="w-full flex items-center justify-between gap-2 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 px-3.5 py-2 text-xs font-medium text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <span className="inline-flex items-center gap-2">
                  {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-slate-600" />}
                  <span>{theme === 'dark' ? 'Light Mode' : 'Dark Mode'}</span>
                </span>
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">{theme}</span>
              </button>
              <PWAInstallButton />
            </div>
          </aside>

          {/* Main Content Viewport */}
          <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 space-y-6">
            {/* Pipeline Overview Banner */}
            <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 text-balance">
                  TrustChain AI - a self-auditing AI decision engine
                </h1>
                <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                  {meta?.trace_schema || 'trustchain.trace/1.0'} · Pure standard library Python 3.9+
                </span>
              </div>
              <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed max-w-4xl">
                Pipeline for every decision (all of it is written to a tamper-evident audit trail):
              </p>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-mono text-teal-800 dark:text-teal-300">
                {PIPELINE_STEPS.map((step, i) => (
                  <React.Fragment key={step}>
                    <span>{step}</span>
                    {i < PIPELINE_STEPS.length - 1 && (
                      <span aria-hidden="true" className="text-slate-400 dark:text-slate-600">
                        →
                      </span>
                    )}
                  </React.Fragment>
                ))}
              </div>
            </section>

            {error && (
              <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-4 text-xs text-red-700 dark:text-red-300">
                {error}
              </div>
            )}

            {loading || !meta ? (
              <div className="space-y-4">
                <div className="h-24 rounded-xl bg-slate-200/70 dark:bg-slate-800/60 animate-pulse" />
                <div className="h-72 rounded-xl bg-slate-200/70 dark:bg-slate-800/60 animate-pulse" />
              </div>
            ) : (
              <AnimatePresence mode="wait">
                {tab === 'decisions' && (
                  <motion.div
                    key="tab-decisions"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.16 }}
                  >
                    <DecisionWorkbench
                      meta={meta}
                      activeBundle={activeBundle}
                      onCaseUpdate={handleCaseUpdate}
                      onSelectCaseId={handleSelectCaseId}
                    />
                  </motion.div>
                )}

                {tab === 'simulation' && (
                  <motion.div
                    key="tab-simulation"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.16 }}
                  >
                    <SimulationView result={simResult} onResult={setSimResult} />
                  </motion.div>
                )}

                {tab === 'audit' && (
                  <motion.div
                    key="tab-audit"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.16 }}
                  >
                    <AuditLogView meta={meta} onMetaUpdated={setMeta} />
                  </motion.div>
                )}

                {tab === 'config' && (
                  <motion.div
                    key="tab-config"
                    initial={{ opacity: 0, y: 6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -4 }}
                    transition={{ duration: 0.16 }}
                  >
                    <ConfigAndTestsView meta={meta} onMetaUpdated={setMeta} />
                  </motion.div>
                )}
              </AnimatePresence>
            )}
          </main>
        </div>

        {/* Mobile Drawer */}
        <AnimatePresence>
          {mobileNavOpen && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              className="fixed inset-0 z-50 bg-slate-950/60 lg:hidden"
              onClick={() => setMobileNavOpen(false)}
            >
              <motion.aside
                initial={{ x: '-100%' }}
                animate={{ x: 0 }}
                exit={{ x: '-100%' }}
                transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                onClick={(e) => e.stopPropagation()}
                className="w-72 h-full bg-white dark:bg-[#0D1321] border-r border-slate-200 dark:border-slate-800 p-5 flex flex-col justify-between"
              >
                <div className="space-y-6">
                  <div className="flex items-center justify-between">
                    <span className="font-display text-base font-bold text-slate-900 dark:text-slate-100">
                      TrustChain AI
                    </span>
                    <button
                      type="button"
                      onClick={() => setMobileNavOpen(false)}
                      aria-label="Close navigation menu"
                      className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-100 cursor-pointer"
                    >
                      <X className="w-5 h-5" />
                    </button>
                  </div>

                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                    Domain used for the reference implementation: small-business loan approval.
                  </p>

                  <div className="space-y-1">
                    {NAV_ITEMS.map((item) => {
                      const Icon = item.icon;
                      const active = tab === item.id;
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => switchTab(item.id)}
                          className={`w-full flex items-center gap-2.5 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors cursor-pointer ${
                            active
                              ? 'bg-teal-50 dark:bg-teal-950/50 text-teal-800 dark:text-teal-300'
                              : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                          }`}
                        >
                          <Icon className="w-4 h-4 shrink-0" />
                          <span>{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-2.5 pt-4 border-t border-slate-200 dark:border-slate-800">
                  <button
                    type="button"
                    onClick={toggleTheme}
                    className="w-full flex items-center justify-between rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2">
                      {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
                      <span>{theme === 'dark' ? 'Light Mode' : 'Dark Mode'}</span>
                    </span>
                    <span className="font-mono text-[11px] text-slate-500">{theme}</span>
                  </button>
                  <PWAInstallButton />
                </div>
              </motion.aside>
            </motion.div>
          )}
        </AnimatePresence>

        <OfflineIndicator />
      </div>
    </MotionConfig>
  );
}
