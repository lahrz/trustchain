export type DecisionAction = 'APPROVE' | 'DENY' | 'ESCALATE';

export interface FeatureSpec {
  name: string;
  kind: 'numeric' | 'bool';
  tol: number;
  mode: 'abs' | 'rel';
  required: boolean;
  conservative: boolean | null;
  description: string;
}

export interface ObservationInput {
  obs_id?: string;
  feature: string;
  value: number | boolean;
  source: string;
  age_days?: number;
}

export interface EnrichedObservation extends ObservationInput {
  obs_id: string;
  age_days: number;
  base_reliability: number;
  freshness: number;
  eff_reliability: number;
}

export type VerificationTier =
  | 'INDEPENDENTLY_VERIFIED'
  | 'EXTERNAL_ESTIMATE'
  | 'SELF_REPORTED_CLAIM'
  | 'UNVERIFIED_SOURCE';

export interface ProvenanceObservation extends EnrichedObservation {
  verification_tier: VerificationTier;
  verification_label: string;
  verification_note: string;
  aggregation_weight_share: number | null;
  stale_penalty: number;
}

export interface PolicyExplanation extends PolicyEvaluation {
  threshold_rule: string;
  explanation: string;
  overrode_model: boolean;
}

export interface ConflictDetail {
  type: 'SOURCE_DISAGREEMENT' | 'SIGNAL_TENSION';
  feature?: string;
  severity: number;
  spread?: number;
  tolerance_scale?: number;
  resolution?: string;
  resolved_value?: number | boolean;
  higher_weight_source?: string | null;
  weight_explanation?: string;
  observations?: Array<{
    obs_id: string;
    source: string;
    value: number | boolean;
    eff_reliability: number;
    weight_share: number;
    verification_tier: VerificationTier;
    verification_label: string;
  }>;
  supporting_weight?: number;
  opposing_weight?: number;
  strongest_for?: string[];
  strongest_against?: string[];
  note?: string;
}

export interface ConfidenceBreakdown {
  predictive_probability: number;
  uncertainty_interval_80: [number, number];
  interval_width: number;
  model_leans: 'good' | 'bad';
  model_outcome_confidence: number;
  decision_certainty: number;
  decision_certainty_kind: 'POLICY_RULE_ENFORCEMENT' | 'MODEL_ACTION_PROBABILITY' | 'UNCERTAINTY_BAND_ESCALATION';
  decision_certainty_note: string;
  evidence_completeness: number;
}

export interface ContributionReconciliation {
  prior_bias: number;
  positive_sum: number;
  negative_sum: number;
  reconstructed_raw_logit: number;
  raw_logit: number;
  shrink: number;
  shrunk_logit: number;
  cal_a: number;
  cal_b: number;
  calibrated_logit: number;
  p_good: number;
}

export interface CaseAnalysis {
  authoritative_engine_version: number;
  trace_model_version: number;
  is_historical_model: boolean;
  policy_explanations: PolicyExplanation[];
  confidence_breakdown: ConfidenceBreakdown;
  provenance_observations: ProvenanceObservation[];
  conflict_details: ConflictDetail[];
  reconciliation: ContributionReconciliation;
  metrics_delta?: {
    before: MetricsSummary;
    after: MetricsSummary;
  } | null;
}

export interface ResolvedFeature {
  feature: string;
  value: number | boolean;
  reliability: number;
  conflict_severity: number;
  sources: string[];
  obs_ids: string[];
  method: string;
  derived_from?: string[];
}

export interface FeatureContribution {
  feature: string;
  value: number;
  signal: number;
  weight: number;
  reliability: number;
  contribution: number;
  variance: number;
  conflict_severity: number;
  sources: string[];
  obs_ids: string[];
  effect: 'SUPPORTS_APPROVAL' | 'SUPPORTS_DENIAL';
}

export interface ConflictItem {
  type: 'SOURCE_DISAGREEMENT' | 'SIGNAL_TENSION';
  feature?: string;
  severity: number;
  spread?: number;
  observations?: Array<{
    obs_id: string;
    source: string;
    value: number | boolean;
    eff_reliability: number;
  }>;
  resolution?: string;
  resolved_value?: number | boolean;
  supporting_weight?: number;
  opposing_weight?: number;
  strongest_for?: string[];
  strongest_against?: string[];
  note?: string;
}

export interface MissingField {
  field: string;
  required: boolean;
  model_weight: number;
  expected_logit_swing: number;
  variance_added: number;
  note?: string;
}

export interface PolicyEvaluation {
  policy_id: string;
  name: string;
  effect: 'DENY' | 'ESCALATE';
  triggered: boolean;
  blocks_deny: boolean;
  detail: string;
}

export interface ReasoningStep {
  step: number;
  op: string;
  ref: string;
  text: string;
}

export interface GraphNode {
  id: string;
  type: 'SOURCE' | 'OBSERVATION' | 'FEATURE' | 'POLICY' | 'MISSING' | 'DECISION' | 'OUTCOME';
  label?: string;
  reliability?: number;
  feature?: string;
  value?: number | boolean;
  age_days?: number;
  eff_reliability?: number;
  method?: string;
  actual_outcome?: string;
  classification?: string;
  brier?: number;
}

export interface GraphEdge {
  from: string;
  to: string;
  rel: string;
  weight?: number;
  severity?: number;
  expected_swing?: number;
  effect?: string;
  cause?: string;
}

export interface ModelSnapshot {
  version: number;
  weights: Record<string, number>;
  bias: number;
  cal_a: number;
  cal_b: number;
  source_reliability: Record<string, number>;
}

export interface Config {
  approve_thr: number;
  p_lo_floor: number;
  deny_thr: number;
  z_interval: number;
  halflife_days: number;
  default_reliability: number;
  missing_var: number;
  max_amount_auto: number;
  critical_conflict: number;
  lr_weights: number;
  lr_calib: number;
  l2_to_prior: number;
  attribution_trigger: number;
}

export interface Trace {
  schema: string;
  trace_id: string;
  case_id: string;
  created_at: string;
  model_version: number;
  model_snapshot: ModelSnapshot;
  config_snapshot: Config;
  inputs: {
    observations: EnrichedObservation[];
    context: Record<string, unknown>;
  };
  evidence: {
    observations: EnrichedObservation[];
    unknown_features: string[];
    resolved_features: Record<string, ResolvedFeature>;
    contributions: FeatureContribution[];
  };
  reasoning_path: ReasoningStep[];
  conflicts: ConflictItem[];
  missing_information: MissingField[];
  uncertainty: {
    logit: number;
    logit_sd: number;
    shrink: number;
    p_good: number;
    p_good_interval_80: [number, number];
    data_completeness: number;
    max_source_conflict: number;
    mean_source_reliability: number;
  };
  confidence: {
    model_leans: 'good' | 'bad';
    model_confidence: number;
    decision_confidence: number;
    calibration: { a: number; b: number };
  };
  policy: {
    evaluations: PolicyEvaluation[];
    binding: string[];
  };
  decision: {
    action: DecisionAction;
    model_action: DecisionAction;
    decided_by: string;
    reason: string;
  };
  graph: {
    nodes: GraphNode[];
    edges: GraphEdge[];
  };
  replay_digest: string;
}

export interface ErrorAttribution {
  primary_cause: string;
  cause_distribution: Record<string, number>;
  misleading_evidence: Array<{
    feature: string;
    cause: string;
    misleading_logit: number;
    sources: string[];
    reliability: number;
  }>;
  counterfactual_sources: Array<{
    source: string;
    p_good_without: number;
    effect_toward_truth: number;
    action_without: DecisionAction;
    would_have_been_correct: boolean;
  }>;
  blamed_sources: string[];
  recommended_remediation: string;
  note: string;
}

export interface LearningUpdate {
  new_model_version: number;
  source_updates: Record<
    string,
    {
      effect_toward_truth: number;
      logloss_gain: number;
      reliability_before: number | null;
      reliability_after: number;
    }
  >;
  calibration: {
    a: [number, number];
    b: [number, number];
  };
  weight_changes: Record<string, [number, number]>;
  bias: [number, number];
}

export interface OutcomeReport {
  case_id: string;
  trace_id: string;
  predicted_p_good: number;
  predicted_action: DecisionAction;
  actual_outcome: 'GOOD' | 'DEFAULT';
  classification: string;
  brier: number;
  decision_error: boolean;
  surprising_outcome: boolean;
  notes: string;
  error_attribution?: ErrorAttribution;
  learning_update: LearningUpdate;
}

export interface CaseSummary {
  case_id: string;
  trace_id: string;
  created_at: string;
  model_version: number;
  action: DecisionAction;
  model_action: DecisionAction;
  decided_by: string;
  p_good: number;
  p_good_interval_80: [number, number];
  conflicts_count: number;
  missing_count: number;
  has_outcome: boolean;
  outcome: OutcomeReport | null;
}

export interface AuditEntry {
  seq: number;
  ts: string;
  type: string;
  payload: Record<string, unknown>;
  prev_hash: string;
  hash: string;
}

export interface LogVerifyResult {
  ok: boolean;
  first_bad_seq: number | null;
  message: string;
  entries_count?: number;
}

export interface MetricsSummary {
  n: number;
  brier?: number;
  log_loss?: number;
  accuracy?: number;
  ECE?: number;
  approve_n?: number;
  approve_default_rate?: number | null;
  escalation_rate?: number;
  reliability_diagram?: Array<{
    bin: string;
    n: number;
    mean_pred: number;
    observed: number;
  }>;
}

export interface RestoreReport {
  mode: 'COMPLETE_BACKUP' | 'PARTIAL_ENGINE_STATE_ONLY';
  audit_log_restored: boolean;
  audit_log_verified: boolean | null;
  audit_entries_count: number;
  traces_restored: number;
  outcomes_restored: number;
  restored_engine_version: number;
  historical_trace_versions: Record<string, number>;
  warnings: string[];
}

export interface CompleteBackup {
  backup_format: 'trustchain.backup.v1';
  exported_at: string;
  authoritative_engine_version: number;
  audit_log_included: boolean;
  audit_entries_count: number;
  audit_log_verified: boolean;
  engine_state: Record<string, unknown>;
  audit_log: AuditEntry[];
  audit_log_jsonl?: string;
}

export interface EngineMeta {
  engine_version: number;
  trace_schema: string;
  specs: Record<string, FeatureSpec>;
  model_features: string[];
  prior_weights: Record<string, number>;
  prior_bias: number;
  default_source_priors: Record<string, number>;
  true_weights: Record<string, number>;
  true_bias: number;
  true_source_quality: Record<string, string>;
  hand_case: ObservationInput[];
  config: Config;
  snapshot: ModelSnapshot;
  registry: { strength: number; ab: Record<string, [number, number]> };
  cases: CaseSummary[];
  metrics: MetricsSummary;
  log_entries: AuditEntry[];
  log_jsonl_lines?: string[];
  log_verify: LogVerifyResult;
  restore_report?: RestoreReport;
}

export interface CaseBundle {
  engine_version: number;
  trace: Trace;
  outcome: OutcomeReport | null;
  card: string;
  mermaid: string;
  analysis: CaseAnalysis;
  snapshot?: ModelSnapshot;
  registry?: { strength: number; ab: Record<string, [number, number]> };
  cases?: CaseSummary[];
  metrics?: MetricsSummary;
  log_entries?: AuditEntry[];
  log_jsonl_lines?: string[];
  log_verify?: LogVerifyResult;
}

export interface ThresholdTradeoff {
  regime: string;
  approve_thr: number;
  p_lo_floor: number;
  critical_conflict: number;
  approvals: number;
  approval_rate: number;
  approve_default_rate: number | null;
  denies: number;
  false_deny_rate: number | null;
  escalations: number;
  escalation_rate: number;
}

export interface SimulationDiagnostics {
  oracle_bayes_ceiling: number;
  mean_true_p_good: number;
  model_p05_accuracy: number;
  escalated_total: number;
  escalated_true_good_rate: number | null;
  policy_gate_escalations: Record<string, number>;
  model_decision_breakdown: Record<string, number>;
  decided_by_counts: Record<string, number>;
  counterfactual_threshold_tradeoffs: ThresholdTradeoff[];
  findings: string[];
}

export interface SimulationResult {
  n: number;
  seed: number;
  batch: number;
  first_quarter: MetricsSummary;
  last_quarter: MetricsSummary;
  overall: MetricsSummary;
  prior: ModelSnapshot;
  final: ModelSnapshot;
  true_weights: Record<string, number>;
  true_bias: number;
  true_source_quality: Record<string, string>;
  attribution_summary: {
    primary_causes: Record<string, number>;
    blamed_sources: Record<string, number>;
    n: number;
  };
  audit_log_count: number;
  log_verify: LogVerifyResult;
  tamper_test: {
    tampered_seq: number;
    ok: boolean;
    first_bad_seq: number | null;
    message: string;
  };
  cases: Array<{
    case_id: string;
    action: DecisionAction;
    p_good: number;
    actual_outcome: string | null;
    classification: string | null;
    brier: number | null;
    decision_error: boolean;
    has_attribution: boolean;
    primary_cause: string | null;
  }>;
  log_entries_preview: AuditEntry[];
  diagnostics?: SimulationDiagnostics;
}

export interface SelfTestResult {
  ok: boolean;
  tests_run: number;
  failures: number;
  errors: number;
  tests: Array<{
    name: string;
    status: 'ok' | 'fail' | 'error';
    duration_ms: number;
    detail: string | null;
  }>;
  raw_output: string;
}
