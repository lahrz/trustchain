import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Database,
  FlaskConical,
  KeyRound,
  LayoutDashboard,
  Lock,
  Menu,
  Moon,
  Play,
  ShieldCheck,
  Sparkles,
  Sun,
  Unlock,
  X,
} from 'lucide-react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { api, onOperatorAuthRequired } from './api/client';
import { DashboardView } from './components/DashboardView';
import { OperatorAccessModal } from './components/OperatorAccessModal';
import { OfflineIndicator, PWAInstallButton } from './components/PWAControls';
import { useTheme } from './hooks/usePWA';
import type {
  AccessStatus,
  CaseBundle,
  EngineMeta,
  SimulationResult,
  SystemHealth,
} from './types/trustchain';

const DecisionWorkbench = lazy(() =>
  import('./components/DecisionWorkbench').then((m) => ({ default: m.DecisionWorkbench }))
);
const AccountabilityTourView = lazy(() =>
  import('./components/AccountabilityTourView').then((m) => ({ default: m.AccountabilityTourView }))
);
const SimulationView = lazy(() =>
  import('./components/SimulationView').then((m) => ({ default: m.SimulationView }))
);
const ValidationLabView = lazy(() =>
  import('./components/ValidationLabView').then((m) => ({ default: m.ValidationLabView }))
);
const AuditAndGovernanceView = lazy(() =>
  import('./components/AuditAndGovernanceView').then((m) => ({ default: m.AuditAndGovernanceView }))
);

type WorkspaceTab = 'dashboard' | 'decisions' | 'showcase' | 'simulation' | 'validation' | 'governance';

const NAV_ITEMS: Array<{
  id: WorkspaceTab;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'decisions', label: 'Decisions', icon: Activity },
  { id: 'showcase', label: 'Showcase', icon: Sparkles },
  { id: 'simulation', label: 'Simulation', icon: FlaskConical },
  { id: 'validation', label: 'Validation', icon: Database },
  { id: 'governance', label: 'Governance', icon: ShieldCheck },
];

export default function App() {
  const { theme, toggleTheme } = useTheme();
  const [tab, setTab] = useState<WorkspaceTab>('dashboard');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const [meta, setMeta] = useState<EngineMeta | null>(null);
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [accessStatus, setAccessStatus] = useState<AccessStatus | null>(null);
  const [operatorModalOpen, setOperatorModalOpen] = useState(false);
  const [operatorReason, setOperatorReason] = useState<string | null>(null);

  const [activeBundle, setActiveBundle] = useState<CaseBundle | null>(null);
  const [loadingCase, setLoadingCase] = useState(false);
  const [caseLoadError, setCaseLoadError] = useState<string | null>(null);
  const [lastRequestedCaseId, setLastRequestedCaseId] = useState<string | null>(null);
  const caseRequestSeqRef = useRef(0);
  const [simResult, setSimResult] = useState<SimulationResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [runningDemo, setRunningDemo] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshStatus = useCallback(async () => {
    try {
      const [h, a] = await Promise.all([api.getHealth(), api.getAccessStatus()]);
      setHealth(h);
      setAccessStatus(a);
    } catch {
      // non-fatal background telemetry refresh
    }
  }, []);

  const loadEngineWorkspace = useCallback(async () => {
    setLoading(true);
    setError(null);
    setCaseLoadError(null);
    try {
      const [m, h, a] = await Promise.all([api.getMeta(), api.getHealth(), api.getAccessStatus()]);
      setMeta(m);
      setHealth(h);
      setAccessStatus(a);
      if (m.cases.length > 0) {
        const firstId = m.cases[0].case_id;
        setLastRequestedCaseId(firstId);
        try {
          const latest = await api.getCase(firstId);
          setActiveBundle(latest);
        } catch (caseErr) {
          setActiveBundle(null);
          setCaseLoadError(caseErr instanceof Error ? caseErr.message : `Failed to load case ${firstId}`);
        }
      } else {
        setActiveBundle(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to connect to TrustChain engine');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    try {
      localStorage.removeItem('trustchain-cached-meta');
    } catch {
      // ignore storage errors
    }
    void loadEngineWorkspace();
  }, [loadEngineWorkspace]);

  useEffect(() => {
    return onOperatorAuthRequired((apiErr) => {
      setOperatorReason(apiErr.message);
      setOperatorModalOpen(true);
      void refreshStatus();
    });
  }, [refreshStatus]);

  const handleCaseUpdate = (bundle: CaseBundle) => {
    setActiveBundle(bundle);
    setLastRequestedCaseId(bundle.trace.case_id);
    setCaseLoadError(null);
    setLoadingCase(false);
    setMeta((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        engine_version: bundle.engine_version ?? bundle.snapshot?.version ?? prev.engine_version,
        snapshot: bundle.snapshot ?? prev.snapshot,
        registry: bundle.registry ?? prev.registry,
        model_registry: bundle.model_registry ?? prev.model_registry,
        dashboard: bundle.dashboard ?? prev.dashboard,
        cases: bundle.cases ?? prev.cases,
        metrics: bundle.metrics ?? prev.metrics,
        log_entries: bundle.log_entries ?? prev.log_entries,
        log_jsonl_lines: bundle.log_jsonl_lines ?? prev.log_jsonl_lines,
        log_verify: bundle.log_verify ?? prev.log_verify,
      };
    });
    void refreshStatus();
  };

  const handleSelectCaseId = useCallback(async (caseId: string) => {
    const seq = ++caseRequestSeqRef.current;
    setLastRequestedCaseId(caseId);
    setCaseLoadError(null);
    setLoadingCase(true);
    setTab('decisions');
    setMobileNavOpen(false);
    try {
      const b = await api.getCase(caseId);
      if (caseRequestSeqRef.current !== seq) return;
      setActiveBundle(b);
    } catch (err) {
      if (caseRequestSeqRef.current !== seq) return;
      setCaseLoadError(err instanceof Error ? err.message : `Failed to load case ${caseId}`);
    } finally {
      if (caseRequestSeqRef.current === seq) {
        setLoadingCase(false);
      }
    }
  }, []);

  const handleMetaUpdated = (nextMeta: EngineMeta) => {
    setMeta(nextMeta);
    setCaseLoadError(null);
    if (nextMeta.cases.length === 0) {
      setActiveBundle(null);
      setLastRequestedCaseId(null);
    } else if (!activeBundle || !nextMeta.cases.some((c) => c.case_id === activeBundle.trace.case_id)) {
      const targetId = nextMeta.cases[0].case_id;
      setLastRequestedCaseId(targetId);
      void api.getCase(targetId).then((b) => setActiveBundle(b)).catch((err) => {
        setActiveBundle(null);
        setCaseLoadError(err instanceof Error ? err.message : `Failed to load case ${targetId}`);
      });
    }
    void refreshStatus();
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

  const opUnlocked = Boolean(accessStatus?.unlocked);

  return (
    <MotionConfig reducedMotion="user">
      <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-[#090D16] text-slate-900 dark:text-slate-100">
        {/* Top Bar (strict 3-zone contract: Brand — 5 single-line nav links — 1 Primary CTA) */}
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
                switchTab('dashboard');
              }}
              className="font-display text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0"
            >
              TrustChain AI
            </a>
          </div>

          <nav className="hidden lg:flex items-center gap-6 text-sm font-medium">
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
              <div className="space-y-1">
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
                    <span>active_engine</span>
                    <span className="text-slate-900 dark:text-slate-100">
                      Model v{meta.engine_version ?? meta.snapshot.version}
                    </span>
                  </div>
                  {activeBundle && (
                    <div className="flex justify-between font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      <span>inspected_trace</span>
                      <span className="text-slate-900 dark:text-slate-100">
                        Model v{activeBundle.trace.model_version}
                      </span>
                    </div>
                  )}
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
                onClick={() => {
                  setOperatorReason(null);
                  setOperatorModalOpen(true);
                }}
                className={`w-full flex items-center justify-between gap-2 rounded-lg border px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer ${
                  opUnlocked
                    ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                    : 'border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  {opUnlocked ? <Unlock className="w-4 h-4" /> : <KeyRound className="w-4 h-4" />}
                  <span>{opUnlocked ? 'Operator Unlocked' : 'Operator Access'}</span>
                </span>
                <span className="font-mono text-[11px] opacity-80">
                  {opUnlocked ? 'active' : 'read-only'}
                </span>
              </button>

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
            {error && (
              <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-4 text-xs text-red-700 dark:text-red-300 flex flex-wrap items-center justify-between gap-3">
                <span>{error}</span>
                {!meta && (
                  <button
                    type="button"
                    onClick={() => void loadEngineWorkspace()}
                    className="rounded-md border border-red-300 dark:border-red-800 px-3 py-1 font-medium hover:bg-red-100 dark:hover:bg-red-900/40 cursor-pointer"
                  >
                    Retry
                  </button>
                )}
              </div>
            )}

            {loading || !meta ? (
              <div className="space-y-4">
                <div className="h-24 rounded-xl bg-slate-200/70 dark:bg-slate-800/60 animate-pulse" />
                <div className="h-72 rounded-xl bg-slate-200/70 dark:bg-slate-800/60 animate-pulse" />
              </div>
            ) : (
              <Suspense
                fallback={
                  <div className="h-64 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 text-center text-xs text-slate-500">
                    Loading workspace module...
                  </div>
                }
              >
                <div className="w-full min-w-0">
                  {tab === 'dashboard' && (
                    <DashboardView
                      meta={meta}
                      health={health}
                      onMetaUpdated={handleMetaUpdated}
                      onInspectCase={(cid) => void handleSelectCaseId(cid)}
                      onRunDemoBundle={(b) => {
                        handleCaseUpdate(b);
                        setTab('decisions');
                      }}
                      onNavigateTab={(t) => switchTab(t)}
                    />
                  )}

                  {tab === 'decisions' && (
                    <DecisionWorkbench
                      meta={meta}
                      activeBundle={activeBundle}
                      loadingCase={loadingCase}
                      caseLoadError={caseLoadError}
                      onRetryCase={() => {
                        const target = lastRequestedCaseId || activeBundle?.trace.case_id || meta.cases[0]?.case_id;
                        if (target) {
                          void handleSelectCaseId(target);
                        } else {
                          void loadEngineWorkspace();
                        }
                      }}
                      onCaseUpdate={handleCaseUpdate}
                      onSelectCaseId={(cid) => void handleSelectCaseId(cid)}
                    />
                  )}

                  {tab === 'showcase' && (
                    <AccountabilityTourView
                      meta={meta}
                      accessStatus={accessStatus}
                      onMetaUpdated={handleMetaUpdated}
                      onCaseUpdated={handleCaseUpdate}
                      onOpenCase={(cid) => void handleSelectCaseId(cid)}
                      onRequestUnlock={(reason) => {
                        setOperatorReason(reason || null);
                        setOperatorModalOpen(true);
                      }}
                      onNavigateTab={(t) => switchTab(t)}
                    />
                  )}

                  {tab === 'simulation' && (
                    <SimulationView result={simResult} onResult={setSimResult} />
                  )}

                  {tab === 'validation' && <ValidationLabView />}

                  {tab === 'governance' && (
                    <AuditAndGovernanceView
                      meta={meta}
                      onMetaUpdated={handleMetaUpdated}
                      onSelectCaseId={(cid) => void handleSelectCaseId(cid)}
                    />
                  )}
                </div>
              </Suspense>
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
                    onClick={() => {
                      setMobileNavOpen(false);
                      setOperatorReason(null);
                      setOperatorModalOpen(true);
                    }}
                    className="w-full flex items-center justify-between rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5 text-xs font-medium text-slate-800 dark:text-slate-200 cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-2">
                      {opUnlocked ? <Lock className="w-4 h-4 text-emerald-500" /> : <KeyRound className="w-4 h-4" />}
                      <span>{opUnlocked ? 'Operator Unlocked' : 'Operator Access'}</span>
                    </span>
                    <span className="font-mono text-[11px] text-slate-500">{opUnlocked ? 'active' : 'locked'}</span>
                  </button>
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

        <OperatorAccessModal
          open={operatorModalOpen}
          reason={operatorReason}
          accessStatus={accessStatus}
          onClose={() => {
            setOperatorModalOpen(false);
            setOperatorReason(null);
          }}
          onChanged={() => void refreshStatus()}
        />

        <OfflineIndicator />
      </div>
    </MotionConfig>
  );
}
