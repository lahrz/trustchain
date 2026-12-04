import React, { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  FlaskConical,
  GitCompare,
  KeyRound,
  Lock,
  Play,
  RefreshCw,
  RotateCcw,
  Scale,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Unlock,
} from 'lucide-react';
import { api } from '../api/client';
import type {
  AccessStatus,
  CaseBundle,
  CounterfactualResult,
  EngineMeta,
  LogVerifyResult,
  RobustnessResult,
} from '../types/trustchain';

interface AccountabilityTourViewProps {
  meta: EngineMeta;
  accessStatus: AccessStatus | null;
  onMetaUpdated: (meta: EngineMeta) => void;
  onCaseUpdated?: (bundle: CaseBundle) => void;
  onOpenCase: (caseId: string) => void;
  onRequestUnlock: (reason?: string) => void;
  onNavigateTab: (tab: 'decisions' | 'simulation' | 'validation' | 'governance') => void;
}

const CERTAINTY_LAYERS = [
  {
    title: '1. Predictive Confidence',
    metric: 'p(good) & 80% [p_lo, p_hi]',
    meaning: 'Calibrated statistical probability estimate of borrower repayment and its epistemic uncertainty band width.',
    example: 'On DEMO-001, p(good) stays uncertain (0.7861 with wide 80% band [0.53, 0.96]) because evidence disagrees.',
  },
  {
    title: '2. Evidence Reliability',
    metric: 'eff_reliability · freshness',
    meaning: 'Trust weight assigned to each observation from learned Beta reliability priors decayed exponentially by age_days.',
    example: 'credit_bureau & bank_statements outweigh unverified applicant_self_report and third_party_scorer.',
  },
  {
    title: '3. Policy Rule Certainty',
    metric: '1.000 (rule enforcement)',
    meaning: 'Boolean deterministic certainty that an explicit compliance guardrail (e.g., P-001 Sanctions, P-006 Conflict) triggered.',
    example: 'SANC-002 shows policy certainty 1.000 ONLY for rule firing—never claiming 100% certainty about real-world behavior.',
  },
  {
    title: '4. Decision Certainty',
    metric: '1 − |2p − 1| or calibrated prob',
    meaning: 'Distance from decision thresholds separated from Stage 1 model action so escalation ambiguity is never hidden.',
    example: 'Prevents black-box false confidence when a high point estimate masks missing collateral or conflict.',
  },
];

const THIRTEEN_CAPABILITY_MATRIX = [
  {
    capability: '1. Multi-Source Provenance & Verification Tiers',
    trustchain: 'Tracks 4 authenticity tiers & per-observation base → effective reliability',
    rules: 'Flat input map; no provenance model',
    xai: 'Assumes single consolidated table',
    logs: 'Records raw JSON only if logged externally',
    llm: 'Unstructured prompt text; mixes trusted & unverified text',
  },
  {
    capability: '2. Same-Source Correlated Duplicate Collapse',
    trustchain: 'Deduplicates repeated (feature, source) claims; prevents weight inflation',
    rules: 'May fire rules repeatedly or last-write-wins',
    xai: 'Requires manual pre-aggregation pipeline',
    logs: 'Stores duplicate inputs without weighting guard',
    llm: 'Amplifies repeated claims in context window',
  },
  {
    capability: '3. Exponential Temporal Freshness Decay',
    trustchain: 'Applies 0.5^(age_days / halflife_days) staleness penalty automatically',
    rules: 'Hard binary cutoff dates at best',
    xai: 'Treats 1-day-old & 90-day-old data identically',
    logs: 'No reliability decay semantics',
    llm: 'Usually ignores observation age',
  },
  {
    capability: '4. Cross-Source Disagreement Detection',
    trustchain: 'Detects tolerance violations, resolves conservatively & preserves all rows',
    rules: 'First-match rule masks disagreement',
    xai: 'Cannot represent conflicting observations for 1 feature',
    logs: 'No conflict computation',
    llm: 'Silently averages or picks a conflicting number',
  },
  {
    capability: '5. Missing-Data Epistemic Interval Floor',
    trustchain: 'Missing weights add variance → widens 80% [p_lo, p_hi] & triggers p_lo_floor',
    rules: 'Missing fields fail or take static defaults',
    xai: 'Imputation hides uncertainty before SHAP runs',
    logs: 'No epistemic interval computation',
    llm: 'Hallucinates fluent certainty despite missing data',
  },
  {
    capability: '6. Strict Model vs. Policy Two-Stage Split',
    trustchain: 'Preserves Stage 1 model_action separately from Stage 2 policy override',
    rules: 'Rules only; no statistical risk ranking',
    xai: 'Explains model score, blind to post-model rules',
    logs: 'Often logs final outcome only',
    llm: 'Prompt rules can conflict or fail non-deterministically',
  },
  {
    capability: '7. Four-Layer Certainty Disambiguation',
    trustchain: 'Separates Predictive p(good), Evidence Rel., Policy Rule (1.000) & Decision',
    rules: 'No probability layer',
    xai: 'Point prediction importance only',
    logs: 'Single opaque score field',
    llm: 'Verbalized overconfidence ("99% certain")',
  },
  {
    capability: '8. Live Evidence Lineage Graph',
    trustchain: 'Interactive DAG: Sources → Observations → Features → Policy → Decision',
    rules: 'Rule firing trace list only',
    xai: 'Bar chart of global/local feature weights',
    logs: 'Flat tabular event lines',
    llm: 'No formal causal dependency graph',
  },
  {
    capability: '9. Non-Mutating Counterfactual Remediation',
    trustchain: 'Evaluates what-if removals/fixes with original_trace_mutated=false proof',
    rules: 'Manual dry-run replay outside prod ledger',
    xai: 'Local counterfactuals without policy layer',
    logs: 'Read-only archival records',
    llm: 'Speculative unverified "what-if" guesses',
  },
  {
    capability: '10. Deterministic 9-Probe Robustness Sweep',
    trustchain: 'Quantifies STABLE vs SENSITIVE flip risk across reliability/age/feature bounds',
    rules: 'No sensitivity quantification',
    xai: 'Local kernel noise sensitive to sampling seed',
    logs: 'None',
    llm: 'Rephrasing changes conclusions unpredictably',
  },
  {
    capability: '11. Immutable Versioned Snapshots & Exact Replay',
    trustchain: 'Embeds model_snapshot + config_snapshot; byte-identical SHA-256 recompute',
    rules: 'Rules repeatable only if old rule table retained',
    xai: 'Post-hoc attributions drift if model retrains',
    logs: 'Records outputs but cannot recompute past logic',
    llm: 'Model API drift & stochastic sampling break replay',
  },
  {
    capability: '12. SHA-256 Hash-Chained JSONL & Tamper Guard',
    trustchain: 'Links prev_hash → hash canonically; rejects tampered backups pre-import',
    rules: 'Standard mutable SQL audit table',
    xai: 'None built-in',
    logs: 'Plain DB rows editable without breaking chain link',
    llm: 'Vendor telemetry console only',
  },
  {
    capability: '13. Closed-Loop Error Attribution & Learning',
    trustchain: 'Causal leave-one-source-out blame + Beta reliability, weight & Platt updates',
    rules: 'Static until engineer edits code',
    xai: 'No closed-loop source down-weighting',
    logs: 'Passive storage only',
    llm: 'Static base weights; does not calibrate Beta priors',
  },
];

interface ScenarioAResult {
  bundle: CaseBundle;
}

interface ScenarioBResult {
  bundle: CaseBundle;
}

interface ScenarioCResult {
  bundle: CaseBundle;
}

interface ScenarioDResult {
  counterfactuals: CounterfactualResult;
  robustness: RobustnessResult;
  reloadedAction: string;
}

interface ScenarioEResult {
  cleanVerify: LogVerifyResult;
  tamperedVerify: LogVerifyResult;
  recheckVerify: LogVerifyResult;
  tamperedSeqProbe: number;
}

interface ScenarioFResult {
  caseId: string;
  versionBefore: number;
  versionAfter: number;
  reliabilityBefore: Record<string, number>;
  updatedBundle: CaseBundle;
  cleanReplay: { case_id: string; ok: boolean; replay_digest: string };
  demoReplay: { case_id: string; ok: boolean; replay_digest: string };
  cleanModelVersion: number;
  demoModelVersion: number;
}

export const AccountabilityTourView: React.FC<AccountabilityTourViewProps> = ({
  meta,
  accessStatus,
  onMetaUpdated,
  onCaseUpdated,
  onOpenCase,
  onRequestUnlock,
  onNavigateTab,
}) => {
  const [runningAE, setRunningAE] = useState(false);
  const [activeStepAE, setActiveStepAE] = useState('');
  const [errorAE, setErrorAE] = useState<string | null>(null);

  const [scenarioA, setScenarioA] = useState<ScenarioAResult | null>(null);
  const [scenarioB, setScenarioB] = useState<ScenarioBResult | null>(null);
  const [scenarioC, setScenarioC] = useState<ScenarioCResult | null>(null);
  const [scenarioD, setScenarioD] = useState<ScenarioDResult | null>(null);
  const [scenarioE, setScenarioE] = useState<ScenarioEResult | null>(null);

  const [runningF, setRunningF] = useState(false);
  const [resettingDemo, setResettingDemo] = useState(false);
  const [errorF, setErrorF] = useState<string | null>(null);
  const [scenarioF, setScenarioF] = useState<ScenarioFResult | null>(null);

  const opUnlocked = Boolean(accessStatus?.unlocked);

  const runScenariosAThroughE = async () => {
    setRunningAE(true);
    setErrorAE(null);
    try {
      setActiveStepAE('Seeding showcase contrast portfolio (CLEAN-001, DEMO-001, SANC-002)...');
      const updatedMeta = await api.seedShowcase();
      onMetaUpdated(updatedMeta);

      setActiveStepAE('Running Scenarios A–C (Clean, Conflicting, Sanctions Policy Override)...');
      const [cleanCase, demoCase, sancCase] = await Promise.all([
        api.getCase('CLEAN-001'),
        api.getCase('DEMO-001'),
        api.getCase('SANC-002'),
      ]);
      setScenarioA({ bundle: cleanCase });
      setScenarioB({ bundle: demoCase });
      setScenarioC({ bundle: sancCase });

      setActiveStepAE('Running Scenario D (Counterfactual Remediation + 9-Probe Robustness)...');
      const [cf, rob, reloadedDemo] = await Promise.all([
        api.getCounterfactuals('DEMO-001', {
          omit_sources: ['third_party_scorer'],
          feature_overrides: {
            credit_score: 730,
            income_monthly: 7500,
            collateral_value: 60000,
          },
        }),
        api.getRobustness('DEMO-001'),
        api.getCase('DEMO-001'),
      ]);
      setScenarioD({
        counterfactuals: cf,
        robustness: rob,
        reloadedAction: reloadedDemo.trace.decision.action,
      });

      setActiveStepAE('Running Scenario E (Authentic Ledger Check + Non-Destructive In-Memory Tamper Probe)...');
      const canonicalLines = updatedMeta.log_jsonl_lines || [];
      const cleanVerify = await api.verifyLog(
        canonicalLines.length > 0
          ? { jsonl_text: canonicalLines.join('\n') }
          : { entries: updatedMeta.log_entries }
      );

      // Clone canonical JSONL strictly in JS memory — persistent server ledger is untouched
      const clonedLines = [...canonicalLines];
      const probeIndex = clonedLines.length > 1 ? 1 : 0;
      let tamperedSeqProbe = updatedMeta.log_entries[probeIndex]?.seq ?? 0;
      let tamperedVerify: LogVerifyResult;
      if (clonedLines[probeIndex]) {
        const parsedLine = JSON.parse(clonedLines[probeIndex]) as { seq?: number; payload?: Record<string, unknown> };
        tamperedSeqProbe = parsedLine.seq ?? tamperedSeqProbe;
        parsedLine.payload = {
          ...(parsedLine.payload || {}),
          tampered_in_memory_probe: true,
        };
        clonedLines[probeIndex] = JSON.stringify(parsedLine);
        tamperedVerify = await api.verifyLog({ jsonl_text: clonedLines.join('\n') });
      } else {
        const clonedEntries = structuredClone(updatedMeta.log_entries);
        if (clonedEntries[probeIndex]) {
          clonedEntries[probeIndex].payload = {
            ...clonedEntries[probeIndex].payload,
            tampered_in_memory_probe: true,
          };
        }
        tamperedVerify = await api.verifyLog({ entries: clonedEntries });
      }
      const recheckVerify = await api.verifyLog({});

      setScenarioE({
        cleanVerify,
        tamperedVerify,
        recheckVerify,
        tamperedSeqProbe,
      });
      setActiveStepAE('');
    } catch (err) {
      setErrorAE(err instanceof Error ? err.message : 'Failed to execute Showcase scenarios A–E.');
      setActiveStepAE('');
    } finally {
      setRunningAE(false);
    }
  };

  const runScenarioF = async () => {
    if (!opUnlocked) {
      onRequestUnlock('Unlock Operator Access to execute Scenario F (live outcome feedback & model version evolution).');
      return;
    }
    setRunningF(true);
    setErrorF(null);
    try {
      const latestMeta = await api.seedShowcase();
      onMetaUpdated(latestMeta);

      const versionBefore = latestMeta.engine_version ?? latestMeta.snapshot.version;
      const reliabilityBefore = { ...latestMeta.snapshot.source_reliability };

      const existingIds = new Set(latestMeta.cases.map((c) => c.case_id));
      let idx = 1;
      let targetCid = `LEARN-SNH-${String(idx).padStart(3, '0')}`;
      while (existingIds.has(targetCid)) {
        const existingCase = latestMeta.cases.find((c) => c.case_id === targetCid);
        if (existingCase && !existingCase.has_outcome) {
          break;
        }
        idx += 1;
        targetCid = `LEARN-SNH-${String(idx).padStart(3, '0')}`;
      }

      if (!existingIds.has(targetCid)) {
        const decidedBundle = await api.decide(targetCid, latestMeta.hand_case, {
          product: 'SMB term loan',
          channel: 'showcase-scenario-f',
        });
        onCaseUpdated?.(decidedBundle);
      }

      const updatedBundle = await api.recordOutcome(
        targetCid,
        false,
        'SNH-26 Scenario F controlled default feedback'
      );
      onCaseUpdated?.(updatedBundle);

      const [cleanReplay, demoReplay, cleanCase, demoCase] = await Promise.all([
        api.replayCheck('CLEAN-001'),
        api.replayCheck('DEMO-001'),
        api.getCase('CLEAN-001'),
        api.getCase('DEMO-001'),
      ]);

      setScenarioF({
        caseId: targetCid,
        versionBefore,
        versionAfter: updatedBundle.outcome?.learning_update.new_model_version ?? updatedBundle.engine_version,
        reliabilityBefore,
        updatedBundle,
        cleanReplay,
        demoReplay,
        cleanModelVersion: cleanCase.trace.model_version,
        demoModelVersion: demoCase.trace.model_version,
      });
    } catch (err) {
      setErrorF(err instanceof Error ? err.message : 'Failed to execute Scenario F outcome learning.');
    } finally {
      setRunningF(false);
    }
  };

  const handleResetDemoEngine = async () => {
    if (!opUnlocked) {
      onRequestUnlock('Unlock Operator Access to reset demo engine state cleanly.');
      return;
    }
    setResettingDemo(true);
    setErrorF(null);
    setErrorAE(null);
    try {
      await api.resetEngine(false);
      const freshMeta = await api.seedShowcase();
      onMetaUpdated(freshMeta);
      setScenarioF(null);
      await runScenariosAThroughE();
    } catch (err) {
      setErrorF(err instanceof Error ? err.message : 'Failed to reset demo engine state.');
    } finally {
      setResettingDemo(false);
    }
  };

  const learningAttr = scenarioF?.updatedBundle.outcome?.error_attribution;
  const learningUpdate = scenarioF?.updatedBundle.outcome?.learning_update;

  return (
    <div className="space-y-6">
      {/* Live Cockpit Hero Banner */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-[11px] font-mono text-teal-700 dark:text-teal-400 font-semibold">
            SNH&apos;26 LIVE TECHNICAL DEMONSTRATION COCKPIT (SCENARIOS A–F)
          </div>
          <h1 className="font-display text-xl font-bold text-slate-900 dark:text-slate-100">
            End-to-End Self-Auditing Decision Showcase
          </h1>
          <p className="text-xs text-slate-600 dark:text-slate-400 max-w-3xl">
            Execute live backend checks across all 6 canonical audit proofs: Clean Evidence (A), Conflicting Escalation (B), Hard Policy Override (C), Non-Mutating Counterfactual Remediation (D), SHA-256 Chain Integrity &amp; Non-Destructive Tamper Probe (E), and Closed-Loop Outcome Learning with Historical Replay Preservation (F).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={runScenariosAThroughE}
            disabled={runningAE || resettingDemo}
            className="inline-flex items-center gap-2 rounded-lg bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 px-4 py-2.5 text-xs font-semibold text-white whitespace-nowrap cursor-pointer disabled:opacity-50"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{runningAE ? 'Executing Scenarios A–E...' : 'Run Scenarios A–E (Public Tour)'}</span>
          </button>

          {opUnlocked && (
            <button
              type="button"
              onClick={handleResetDemoEngine}
              disabled={resettingDemo || runningAE}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3.5 py-2.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-700 cursor-pointer disabled:opacity-50"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{resettingDemo ? 'Resetting...' : 'Reset Demo Engine'}</span>
            </button>
          )}
        </div>
      </div>

      {activeStepAE && (
        <div className="rounded-lg border border-teal-200 dark:border-teal-900/60 bg-teal-50/70 dark:bg-teal-950/30 px-4 py-2.5 text-xs font-mono text-teal-800 dark:text-teal-300 flex items-center gap-2">
          <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
          <span>{activeStepAE}</span>
        </div>
      )}

      {errorAE && (
        <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-3.5 text-xs text-red-700 dark:text-red-300">
          {errorAE}
        </div>
      )}

      {/* 6-Scenario Cockpit Grid (A through F) */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {/* Scenario A */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between gap-3">
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="text-emerald-700 dark:text-emerald-400 font-semibold">SCENARIO A · CLEAN EVIDENCE</span>
              {scenarioA && <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />}
            </div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              CLEAN-001 Verified Baseline Approval
            </h3>
            {scenarioA ? (
              <div className="text-xs font-mono tabular-nums space-y-1 text-slate-700 dark:text-slate-300">
                <div>
                  Stage 1: <strong>{scenarioA.bundle.trace.decision.model_action}</strong> · Stage 2:{' '}
                  <strong className="text-emerald-700 dark:text-emerald-400">
                    {scenarioA.bundle.trace.decision.action}
                  </strong>
                </div>
                <div>
                  p(good)={scenarioA.bundle.trace.uncertainty.p_good.toFixed(4)} · 80% CI [
                  {scenarioA.bundle.trace.uncertainty.p_good_interval_80[0].toFixed(2)},{' '}
                  {scenarioA.bundle.trace.uncertainty.p_good_interval_80[1].toFixed(2)}]
                </div>
                <div>
                  completeness={(scenarioA.bundle.trace.uncertainty.data_completeness * 100).toFixed(0)}% · conflicts=
                  {scenarioA.bundle.trace.conflicts.length} · trace v{scenarioA.bundle.trace.model_version}
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Corroborated credit bureau, bank statements, and KYC inputs align with zero conflicts and 100% completeness.
              </p>
            )}
          </div>
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
            <button
              type="button"
              onClick={() => onOpenCase('CLEAN-001')}
              disabled={!scenarioA && !meta.cases.some((c) => c.case_id === 'CLEAN-001')}
              className="inline-flex items-center gap-1 font-medium text-teal-700 dark:text-teal-400 hover:underline disabled:text-slate-400 disabled:no-underline cursor-pointer"
            >
              <span>Inspect CLEAN-001</span>
              <ArrowRight className="w-3 h-3" />
            </button>
            <span className="font-mono text-[11px] text-slate-400">no auth required</span>
          </div>
        </div>

        {/* Scenario B */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between gap-3">
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="text-amber-700 dark:text-amber-400 font-semibold">SCENARIO B · CONFLICTING DATA</span>
              {scenarioB && <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />}
            </div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              DEMO-001 Source Conflict &amp; Missing Field
            </h3>
            {scenarioB ? (
              <div className="text-xs font-mono tabular-nums space-y-1 text-slate-700 dark:text-slate-300">
                <div>
                  Stage 1: <strong>{scenarioB.bundle.trace.decision.model_action}</strong> (p=
                  {scenarioB.bundle.trace.uncertainty.p_good.toFixed(3)}) → Stage 2:{' '}
                  <strong className="text-amber-700 dark:text-amber-400">
                    {scenarioB.bundle.trace.decision.action}
                  </strong>
                </div>
                <div>
                  decided_by={scenarioB.bundle.trace.decision.decided_by} · conflicts=
                  {scenarioB.bundle.trace.conflicts.length} · missing=
                  {scenarioB.bundle.trace.missing_information.length}
                </div>
                {scenarioB.bundle.analysis.evidence_quality && (
                  <div>
                    dedup={scenarioB.bundle.analysis.evidence_quality.raw_observation_count}→
                    {scenarioB.bundle.analysis.evidence_quality.deduplicated_observation_count} · policy_cert=
                    {scenarioB.bundle.trace.confidence.decision_confidence.toFixed(3)} (rule fired)
                  </div>
                )}
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Self-reported &amp; third-party claims disagree against bureau/bank feeds while collateral is missing, triggering P-006 escalation.
              </p>
            )}
          </div>
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
            <button
              type="button"
              onClick={() => onOpenCase('DEMO-001')}
              disabled={!scenarioB && !meta.cases.some((c) => c.case_id === 'DEMO-001')}
              className="inline-flex items-center gap-1 font-medium text-teal-700 dark:text-teal-400 hover:underline disabled:text-slate-400 disabled:no-underline cursor-pointer"
            >
              <span>Inspect DEMO-001</span>
              <ArrowRight className="w-3 h-3" />
            </button>
            <span className="font-mono text-[11px] text-slate-400">P-006 override</span>
          </div>
        </div>

        {/* Scenario C */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between gap-3">
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="text-red-700 dark:text-red-400 font-semibold">SCENARIO C · HARD POLICY OVERRIDE</span>
              {scenarioC && <ShieldAlert className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0" />}
            </div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              SANC-002 Sanctions Override Proof
            </h3>
            {scenarioC ? (
              <div className="text-xs font-mono tabular-nums space-y-1 text-slate-700 dark:text-slate-300">
                <div>
                  Stage 1: <strong>{scenarioC.bundle.trace.decision.model_action}</strong> (p=
                  {scenarioC.bundle.trace.uncertainty.p_good.toFixed(3)}) → Stage 2:{' '}
                  <strong className="text-red-700 dark:text-red-400">
                    {scenarioC.bundle.trace.decision.action}
                  </strong>
                </div>
                <div>
                  gate={scenarioC.bundle.trace.decision.decided_by} (sanctions_hit=True)
                </div>
                <div className="font-sans text-[11px] text-slate-500 dark:text-slate-400">
                  Deterministic compliance gate blocks approval regardless of borrower score.
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                High-income low-debt borrower flagged with sanctions_hit=True proves P-001 overrides Stage 1 APPROVE to DENY.
              </p>
            )}
          </div>
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
            <button
              type="button"
              onClick={() => onOpenCase('SANC-002')}
              disabled={!scenarioC && !meta.cases.some((c) => c.case_id === 'SANC-002')}
              className="inline-flex items-center gap-1 font-medium text-teal-700 dark:text-teal-400 hover:underline disabled:text-slate-400 disabled:no-underline cursor-pointer"
            >
              <span>Inspect SANC-002</span>
              <ArrowRight className="w-3 h-3" />
            </button>
            <span className="font-mono text-[11px] text-slate-400">P-001 override</span>
          </div>
        </div>

        {/* Scenario D */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between gap-3">
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="text-teal-700 dark:text-teal-400 font-semibold">SCENARIO D · WHAT-IF &amp; ROBUSTNESS</span>
              {scenarioD && <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />}
            </div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Non-Mutating Remediation Flip
            </h3>
            {scenarioD ? (
              <div className="text-xs font-mono tabular-nums space-y-1 text-slate-700 dark:text-slate-300">
                <div>
                  remediated: {scenarioD.counterfactuals.baseline.final_action} →{' '}
                  <strong className="text-emerald-700 dark:text-emerald-400">
                    {scenarioD.counterfactuals.custom_result?.final_action}
                  </strong>{' '}
                  (p={scenarioD.counterfactuals.custom_result?.p_good.toFixed(4)})
                </div>
                <div>
                  original_trace_mutated={String(scenarioD.counterfactuals.original_trace_mutated)} · stored DEMO-001=
                  {scenarioD.reloadedAction}
                </div>
                <div>
                  9-probe sweep: {scenarioD.robustness.stability_label} · spread=
                  {scenarioD.robustness.p_good_spread.toFixed(3)} ({scenarioD.robustness.final_action_flips} flips)
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Tests removing noisy third_party_scorer + supplying collateral/verified financials while verifying DEMO-001 remains unchanged.
              </p>
            )}
          </div>
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
            <button
              type="button"
              onClick={() => onOpenCase('DEMO-001')}
              disabled={!meta.cases.some((c) => c.case_id === 'DEMO-001')}
              className="inline-flex items-center gap-1 font-medium text-teal-700 dark:text-teal-400 hover:underline disabled:text-slate-400 disabled:no-underline cursor-pointer"
            >
              <span>Open What-If Sandbox</span>
              <ArrowRight className="w-3 h-3" />
            </button>
            <span className="font-mono text-[11px] text-slate-400">immutable proof</span>
          </div>
        </div>

        {/* Scenario E */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between gap-3">
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="text-teal-700 dark:text-teal-400 font-semibold">SCENARIO E · TAMPER PROOF</span>
              {scenarioE && scenarioE.cleanVerify.ok && !scenarioE.tamperedVerify.ok && scenarioE.recheckVerify.ok && (
                <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              )}
            </div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Hash Chain Check &amp; Non-Destructive Probe
            </h3>
            {scenarioE ? (
              <div className="text-xs font-mono tabular-nums space-y-1 text-slate-700 dark:text-slate-300">
                <div>
                  1. persisted ledger: <strong className="text-emerald-700 dark:text-emerald-400">ok={String(scenarioE.cleanVerify.ok)}</strong> ({scenarioE.cleanVerify.entries_count} entries)
                </div>
                <div>
                  2. memory-mutated clone (seq {scenarioE.tamperedSeqProbe}):{' '}
                  <strong className="text-red-700 dark:text-red-400">ok={String(scenarioE.tamperedVerify.ok)}</strong>{' '}
                  (caught bad_seq={scenarioE.tamperedVerify.first_bad_seq})
                </div>
                <div>
                  3. live storage re-verify:{' '}
                  <strong className="text-emerald-700 dark:text-emerald-400">ok={String(scenarioE.recheckVerify.ok)}</strong> (zero state corruption)
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Verifies live SHA-256 chain links, submits a cloned payload with a single altered field to prove detection, and confirms live disk remains uncorrupted.
              </p>
            )}
          </div>
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between text-xs">
            <button
              type="button"
              onClick={() => onNavigateTab('governance')}
              className="inline-flex items-center gap-1 font-medium text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
            >
              <span>Inspect Audit Chain</span>
              <ArrowRight className="w-3 h-3" />
            </button>
            <span className="font-mono text-[11px] text-slate-400">SHA-256 chain</span>
          </div>
        </div>

        {/* Scenario F */}
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between gap-3">
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-mono">
              <span className="text-teal-700 dark:text-teal-400 font-semibold">SCENARIO F · OUTCOME LEARNING</span>
              {opUnlocked ? (
                <Unlock className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              ) : (
                <Lock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
              )}
            </div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Live Feedback, Versioning &amp; Historical Replay
            </h3>
            {scenarioF ? (
              <div className="text-xs font-mono tabular-nums space-y-1 text-slate-700 dark:text-slate-300">
                <div>
                  case={scenarioF.caseId} · model <strong>v{scenarioF.versionBefore} → v{scenarioF.versionAfter}</strong>
                </div>
                <div>
                  primary_cause={learningAttr?.primary_cause || 'n/a'} · blamed=
                  {learningAttr?.blamed_sources.join(', ') || 'none'}
                </div>
                <div className="text-emerald-700 dark:text-emerald-400 font-semibold">
                  historical replay: CLEAN-001 (v{scenarioF.cleanModelVersion})={String(scenarioF.cleanReplay.ok)} · DEMO-001 (v
                  {scenarioF.demoModelVersion})={String(scenarioF.demoReplay.ok)}
                </div>
              </div>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                Records a controlled <span className="font-mono">DEFAULT</span> outcome on an isolated demo learning case, attributes source error, evolves active model version, and proves old traces replay identically.
              </p>
            )}
          </div>
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-xs">
            {opUnlocked ? (
              <button
                type="button"
                onClick={runScenarioF}
                disabled={runningF || resettingDemo}
                className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 px-3 py-1.5 font-semibold hover:opacity-90 cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{runningF ? 'Updating...' : scenarioF ? 'Run Another Trial' : 'Execute Scenario F'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => onRequestUnlock('Unlock Operator Access to execute Scenario F (live outcome learning).')}
                className="inline-flex items-center gap-1.5 rounded-md border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 px-3 py-1.5 font-semibold hover:bg-amber-100 dark:hover:bg-amber-950/70 cursor-pointer"
              >
                <KeyRound className="w-3.5 h-3.5" />
                <span>Unlock Operator for Scenario F</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => onNavigateTab('simulation')}
              className="inline-flex items-center gap-1 font-medium text-slate-600 dark:text-slate-300 hover:underline cursor-pointer"
            >
              <FlaskConical className="w-3 h-3" />
              <span>800-Loan Sim</span>
            </button>
          </div>
        </div>
      </div>

      {errorF && (
        <div className="rounded-xl border border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-950/30 p-3.5 text-xs text-red-700 dark:text-red-300">
          {errorF}
        </div>
      )}

      {/* Scenario D Detailed Table */}
      {scenarioD && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <GitCompare className="w-4 h-4 text-teal-700 dark:text-teal-400" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Scenario D Measured Results: DEMO-001 Counterfactual Remediation (Non-Mutating)
              </h2>
            </div>
            <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
              baseline={scenarioD.counterfactuals.baseline.final_action} (p=
              {scenarioD.counterfactuals.baseline.p_good.toFixed(3)}) · original_trace_mutated=
              {String(scenarioD.counterfactuals.original_trace_mutated)}
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-mono">
                  <th className="py-2 pr-3 font-medium">counterfactual scenario</th>
                  <th className="py-2 px-2 font-medium">changed inputs</th>
                  <th className="py-2 px-2 font-medium text-right">p_good</th>
                  <th className="py-2 px-2 font-medium">80% interval</th>
                  <th className="py-2 px-2 font-medium">model</th>
                  <th className="py-2 pl-2 font-medium">final action (decided_by)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70 font-mono tabular-nums">
                {[
                  ...(scenarioD.counterfactuals.custom_result
                    ? [
                        {
                          ...scenarioD.counterfactuals.custom_result,
                          label: 'Custom Remediation (Verified Credit/Income/Collateral)',
                        },
                      ]
                    : []),
                  ...scenarioD.counterfactuals.scenarios,
                ].map((sc) => (
                  <tr key={sc.label}>
                    <td className="py-2.5 pr-3 font-sans font-semibold text-slate-900 dark:text-slate-100">
                      {sc.label}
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
                        sc.final_action === 'APPROVE'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : sc.final_action === 'DENY'
                            ? 'text-red-700 dark:text-red-400'
                            : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {sc.final_action} ({sc.decided_by})
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Scenario F Measured Outcome Learning & Historical Replay Card */}
      {scenarioF && learningUpdate && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-teal-700 dark:text-teal-400" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Scenario F Measured Result: Closed-Loop Learning ({scenarioF.caseId})
              </h2>
            </div>
            <div className="flex items-center gap-3 text-xs font-mono tabular-nums">
              <span className="text-slate-600 dark:text-slate-300">
                Engine: Model v{scenarioF.versionBefore} →{' '}
                <strong className="text-teal-700 dark:text-teal-400">v{scenarioF.versionAfter}</strong>
              </span>
              <button
                type="button"
                onClick={() => onOpenCase(scenarioF.caseId)}
                className="text-teal-700 dark:text-teal-400 hover:underline cursor-pointer"
              >
                Inspect {scenarioF.caseId} →
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 text-xs">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 space-y-2">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                Source Reliability &amp; Weight Updates
              </div>
              <div className="space-y-1 font-mono tabular-nums">
                {Object.entries(learningUpdate.source_updates).map(([src, su]) => (
                  <div key={src} className="flex items-center justify-between text-slate-700 dark:text-slate-300">
                    <span>{src}</span>
                    <span>
                      {(su.reliability_before ?? scenarioF.reliabilityBefore[src] ?? 0).toFixed(3)} →{' '}
                      <strong className="text-slate-900 dark:text-slate-100">{su.reliability_after.toFixed(3)}</strong>{' '}
                      (gain={su.logloss_gain >= 0 ? '+' : ''}
                      {su.logloss_gain.toFixed(3)})
                    </span>
                  </div>
                ))}
              </div>
              {learningAttr && (
                <p className="text-[11px] text-slate-500 dark:text-slate-400 pt-1">
                  <strong>Attribution:</strong> {learningAttr.primary_cause} •{' '}
                  {learningAttr.recommended_remediation}
                </p>
              )}
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3.5 space-y-2">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                Historical Version Isolation &amp; Replay Proof
              </div>
              <div className="space-y-1.5 font-mono tabular-nums text-slate-700 dark:text-slate-300">
                <div>
                  CLEAN-001: decided_with=<strong>Model v{scenarioF.cleanModelVersion}</strong> (frozen) · replay_match=
                  <strong className="text-emerald-700 dark:text-emerald-400">
                    {String(scenarioF.cleanReplay.ok)}
                  </strong>
                </div>
                <div>
                  DEMO-001: decided_with=<strong>Model v{scenarioF.demoModelVersion}</strong> (frozen) · replay_match=
                  <strong className="text-emerald-700 dark:text-emerald-400">
                    {String(scenarioF.demoReplay.ok)}
                  </strong>
                </div>
                <div className="text-[11px] font-sans text-slate-500 dark:text-slate-400">
                  Historical traces preserve their exact snapshot weights &amp; reproduce byte-identical SHA-256 digests even after Model v{scenarioF.versionAfter} becomes active.
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Explicit 4-Layer Certainty Separation */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <Scale className="w-4 h-4 text-teal-700 dark:text-teal-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              How TrustChain Separates Predictive, Evidence, Policy &amp; Decision Certainty
            </h2>
          </div>
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
            Zero Ambiguity Contract
          </span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          {CERTAINTY_LAYERS.map((layer) => (
            <div
              key={layer.title}
              className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/40 p-3.5 space-y-1.5"
            >
              <div className="font-semibold text-slate-900 dark:text-slate-100">{layer.title}</div>
              <div className="font-mono text-[11px] text-teal-700 dark:text-teal-400">{layer.metric}</div>
              <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">{layer.meaning}</p>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed border-t border-slate-200/70 dark:border-slate-700/60 pt-1.5">
                {layer.example}
              </p>
            </div>
          ))}
        </div>
      </div>

      {/* Complete 13-Capability Judge Differentiation Matrix */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-2">
            <RefreshCw className="w-4 h-4 text-teal-700 dark:text-teal-400" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              13-Capability Technical Comparison Against Conventional Systems
            </h2>
          </div>
          <span className="text-xs text-slate-500 dark:text-slate-400">
            SNH-AI-05 Architectural Differentiation Matrix
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-xs text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 font-mono">
                <th className="py-2 pr-3 font-medium">capability</th>
                <th className="py-2 px-2 font-medium text-teal-700 dark:text-teal-400">TrustChain AI</th>
                <th className="py-2 px-2 font-medium">Rule Engine</th>
                <th className="py-2 px-2 font-medium">XAI (SHAP/LIME)</th>
                <th className="py-2 px-2 font-medium">Basic Audit Log</th>
                <th className="py-2 pl-2 font-medium">LLM Chatbot</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/70">
              {THIRTEEN_CAPABILITY_MATRIX.map((row) => (
                <tr key={row.capability}>
                  <td className="py-2.5 pr-3 font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                    {row.capability}
                  </td>
                  <td className="py-2.5 px-2 font-medium text-teal-800 dark:text-teal-300">{row.trustchain}</td>
                  <td className="py-2.5 px-2 text-slate-600 dark:text-slate-400">{row.rules}</td>
                  <td className="py-2.5 px-2 text-slate-600 dark:text-slate-400">{row.xai}</td>
                  <td className="py-2.5 px-2 text-slate-600 dark:text-slate-400">{row.logs}</td>
                  <td className="py-2.5 pl-2 text-slate-600 dark:text-slate-400">{row.llm}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
