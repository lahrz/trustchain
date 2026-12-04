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

export interface EvidenceQualityItem {
  obs_id: string;
  feature: string;
  source: string;
  verification_tier: VerificationTier;
  verification_label: string;
  freshness: number;
  eff_reliability: number;
  deduplicated_retained: boolean;
  status: 'TRUSTED' | 'DISCOUNTED' | 'FLAGGED';
  reason: string;
}

export interface EvidenceQualityAnalysis {
  raw_observation_count: number;
  deduplicated_observation_count: number;
  correlated_duplicates_collapsed: number;
  independent_sources_count: number;
  verified_observation_share: number;
  mean_freshness: number;
  mean_eff_reliability: number;
  completeness: number;
  counts: {
    trusted: number;
    discounted: number;
    flagged: number;
  };
  items: EvidenceQualityItem[];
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
  decision_certainty_kind:
    | 'POLICY_RULE_ENFORCEMENT'
    | 'MODEL_ACTION_PROBABILITY'
    | 'UNCERTAINTY_BAND_ESCALATION';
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
  evidence_quality?: EvidenceQualityAnalysis;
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

export interface ModelRegistryEntry {
  version: number;
  created_at: string;
  update_reason: string;
  trigger_case_id: string | null;
  trigger_outcome: string | null;
  config_snapshot: Config;
  weights: Record<string, number>;
  bias: number;
  cal_a: number;
  cal_b: number;
  source_reliability: Record<string, number>;
  portfolio_metrics: MetricsSummary;
  compatible_trace_count: number;
  is_active: boolean;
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

export interface DashboardStats {
  total_decisions: number;
  approved_count: number;
  denied_count: number;
  escalated_count: number;
  conflict_cases_count: number;
  conflict_rate: number;
  missing_cases_count: number;
  missing_rate: number;
  policy_override_count: number;
  policy_override_rate: number;
  mean_p_good: number | null;
  mean_interval_width: number | null;
  avg_completeness: number | null;
  outcomes_recorded: number;
  audit_entries_count: number;
  audit_chain_ok: boolean;
  audit_chain_message: string;
  latest_audit_ts: string | null;
  latest_model_update: string | null;
  latest_model_reason: string | null;
  recent_activity: Array<{
    case_id: string;
    created_at: string;
    model_version: number;
    action: DecisionAction;
    model_action: DecisionAction;
    decided_by: string;
    p_good: number;
    conflicts_count: number;
    missing_count: number;
    has_outcome: boolean;
    outcome_label: string | null;
    classification: string | null;
  }>;
  evidence_integrity_scope: {
    hash_chain: string;
    replay_determinism: string;
    source_authenticity_limit: string;
    storage_limit: string;
  };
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
  model_registry?: ModelRegistryEntry[];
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
  model_registry?: ModelRegistryEntry[];
  dashboard?: DashboardStats;
  cases: CaseSummary[];
  metrics: MetricsSummary;
  log_entries: AuditEntry[];
  log_jsonl_lines?: string[];
  log_verify: LogVerifyResult;
  restore_report?: RestoreReport;
  showcase_created?: string[];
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
  model_registry?: ModelRegistryEntry[];
  dashboard?: DashboardStats;
  cases?: CaseSummary[];
  metrics?: MetricsSummary;
  log_entries?: AuditEntry[];
  log_jsonl_lines?: string[];
  log_verify?: LogVerifyResult;
}

export interface CounterfactualScenario {
  label: string;
  description: string;
  hypothetical: true;
  changed_inputs: string[];
  p_good: number;
  p_good_interval_80: [number, number];
  model_action: DecisionAction;
  model_reason: string;
  final_action: DecisionAction;
  decided_by: string;
  conflicts_count: number;
  missing_count: number;
  data_completeness: number;
}

export interface CounterfactualResult {
  case_id: string;
  trace_id: string;
  model_version: number;
  hypothetical: true;
  original_trace_mutated: false;
  baseline: Omit<CounterfactualScenario, 'label' | 'description' | 'hypothetical' | 'changed_inputs'>;
  scenarios: CounterfactualScenario[];
  custom_result: CounterfactualScenario | null;
}

export interface RobustnessPerturbation {
  name: string;
  category: 'reliability' | 'freshness' | 'feature_value';
  p_good: number;
  delta_p_good: number;
  model_action: DecisionAction;
  final_action: DecisionAction;
  decided_by: string;
  final_changed: boolean;
  model_changed: boolean;
}

export interface RobustnessResult {
  case_id: string;
  trace_id: string;
  baseline_action: DecisionAction;
  baseline_model_action: DecisionAction;
  baseline_p_good: number;
  stability_label: 'STABLE' | 'SENSITIVE';
  model_stability_label: 'STABLE' | 'SENSITIVE';
  perturbations_tested: number;
  final_action_flips: number;
  model_action_flips: number;
  min_p_good: number;
  max_p_good: number;
  p_good_spread: number;
  decision_changing_inputs: string[];
  instability_drivers: Array<{ category: string; max_abs_p_shift: number }>;
  perturbations: RobustnessPerturbation[];
  methodology_note: string;
}

export interface CaseComparisonSide {
  case_id: string;
  trace_id: string;
  model_version: number;
  action: DecisionAction;
  model_action: DecisionAction;
  decided_by: string;
  p_good: number;
  p_good_interval_80: [number, number];
  data_completeness: number;
  max_source_conflict: number;
  conflicts_count: number;
  missing_count: number;
  outcome: OutcomeReport | null;
}

export interface CaseComparison {
  case_a: CaseComparisonSide;
  case_b: CaseComparisonSide;
  p_good_delta: number;
  feature_diffs: Array<{
    feature: string;
    value_a: number | boolean | null;
    value_b: number | boolean | null;
    rel_a: number | null;
    rel_b: number | null;
    contrib_a: number | null;
    contrib_b: number | null;
    contrib_delta: number;
  }>;
}

export interface PaginatedCases {
  items: CaseSummary[];
  total: number;
  page: number;
  page_size: number;
  total_pages: number;
}

export interface ConfusionMatrix {
  tp_approve_good: number;
  fp_approve_default: number;
  tn_deny_default: number;
  fn_deny_good: number;
  escalated_good: number;
  escalated_default: number;
  automated_total: number;
  total_goods: number;
  total_defaults: number;
  false_positive_rate: number | null;
  false_negative_rate: number | null;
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
  policy_override_count?: number;
  policy_override_rate?: number;
  confusion_matrix?: ConfusionMatrix;
  policy_gate_escalations: Record<string, number>;
  model_decision_breakdown: Record<string, number>;
  decided_by_counts: Record<string, number>;
  counterfactual_threshold_tradeoffs: ThresholdTradeoff[];
  synthetic_limitations?: string;
  findings: string[];
}

export interface SimulationBatchPoint {
  batch_index: number;
  cases_range: string;
  cases_processed: number;
  batch_size: number;
  model_version: number;
  batch_brier?: number | null;
  batch_log_loss?: number | null;
  batch_accuracy?: number | null;
  cum_brier?: number | null;
  cum_log_loss?: number | null;
  cum_accuracy?: number | null;
  cum_ece?: number | null;
  cum_approve_default_rate?: number | null;
  cum_escalation_rate?: number | null;
  cal_a: number;
  cal_b: number;
  source_reliability: Record<string, number>;
}

export interface SimulationResult {
  n: number;
  seed: number;
  batch: number;
  duration_ms?: number;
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
  batch_progression?: SimulationBatchPoint[];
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

export interface AccessStatus {
  protection_enabled: boolean;
  configured_via: 'env' | 'file' | 'unset';
  setup_required: boolean;
  unlocked: boolean;
  protected_routes: string[];
  public_routes: string[];
}

export interface SystemHealth {
  status: string;
  auth_required: boolean;
  operator_protection: boolean;
  operator_unlocked: boolean;
  operator_setup_required: boolean;
  bridge_alive: boolean;
  uptime_s: number;
  memory_rss_mb: number;
  cache: {
    meta_hits: number;
    meta_misses: number;
  };
}

export interface ValidationDatasetInspection {
  dataset_name: string;
  dataset_path: string;
  dataset_sha256: string;
  file_size_bytes: number;
  dual_header_detected: boolean;
  header_line_1: string[];
  header_line_2: string[];
  rows_count: number;
  columns_count: number;
  target_column: string;
  excluded_identifier: string;
  behavioral_features: string[];
  sensitive_attributes_quarantined: string[];
  missing_values_count: number;
  non_integer_values_count: number;
  duplicate_ids_count: number;
  unique_19_feature_profiles: number;
  repeated_19_feature_profiles: number;
  extra_duplicate_19_feature_rows: number;
  conflicting_target_19_feature_profiles: number;
  conflicting_target_19_feature_rows?: number;
  unique_23_feature_profiles: number;
  conflicting_target_23_feature_profiles: number;
  class_balance: {
    non_default_0: number;
    default_1: number;
    default_rate: number;
    non_default_rate: number;
  };
  anomalies: {
    education_undocumented_codes_count: number;
    marriage_undocumented_codes_count: number;
    negative_bill_rows_count: number;
    pay_1_column_absent: boolean;
    pay_0_inactive_minus2_count: number;
    pay_0_revolving_zero_count: number;
  };
  limitations: string[];
}

export interface ValidationBootstrapMetric {
  estimate: number;
  ci_95: [number, number];
  se: number;
}

export interface ValidationModelComparison {
  label: string;
  model_a: string;
  model_b: string;
  n_boot: number;
  delta_pr_auc: ValidationBootstrapMetric & { ci_excludes_zero: boolean };
  delta_roc_auc: ValidationBootstrapMetric & { ci_excludes_zero: boolean };
  delta_brier_score: ValidationBootstrapMetric & { ci_excludes_zero: boolean };
}

export interface ValidationMetricDefinition {
  name: string;
  formula: string;
  denominator: string;
  scope: string;
}

export interface ValidationModelResult {
  model_id: string;
  model_name: string;
  category: string;
  measured_scope: string;
  n_test: number;
  threshold: number;
  metrics: {
    pr_auc: number;
    roc_auc: number;
    precision: number;
    recall: number;
    f1: number;
    accuracy: number;
    overall_population_accuracy?: number;
    brier_score: number;
    log_loss: number;
    ece: number;
    false_approval_rate: number | null;
    false_positive_rate_default: number;
  };
  bootstrap_ci_95?: {
    n_boot: number;
    method: string;
    pr_auc: ValidationBootstrapMetric;
    roc_auc: ValidationBootstrapMetric;
    brier_score: ValidationBootstrapMetric;
  };
  confusion_matrix: {
    tp_predicted_default_actual_default: number;
    fp_predicted_default_actual_good: number;
    tn_predicted_good_actual_good: number;
    fn_predicted_good_actual_default: number;
    total_predicted_default: number;
    total_predicted_approved: number;
  };
  three_way_policy_metrics?: {
    approved_total: number;
    approved_good: number;
    approved_default: number;
    denied_total: number;
    denied_good: number;
    denied_default: number;
    escalated_total: number;
    escalated_good: number;
    escalated_default: number;
    automated_coverage_rate: number;
    escalation_rate: number;
    false_approval_rate: number | null;
    escalated_default_rate: number | null;
    automated_accuracy: number | null;
    automated_decision_denominator?: number;
    overall_binary_accuracy_all_test?: number;
    escalation_outcomes?: {
      escalated_total: number;
      escalated_good: number;
      escalated_default: number;
      escalated_default_rate: number | null;
      population_default_rate: number;
      risk_enrichment_ratio: number | null;
      share_of_all_test_defaults: number | null;
      accounting_note: string;
    };
  };
  reliability_diagram: Array<{
    bin: string;
    bin_mid: number;
    n: number;
    mean_pred: number | null;
    observed_default_rate: number | null;
  }>;
  calibration_params: Record<string, unknown>;
  model_params: Record<string, unknown>;
}

export interface ValidationTradeoffRow {
  regime: string;
  approve_p_good_thr: number;
  p_lo_floor: number;
  tension_cap: number;
  coverage_rate: number;
  escalation_rate: number;
  approved_count: number;
  denied_count: number;
  escalated_count: number;
  false_approval_rate: number | null;
  automated_accuracy: number | null;
}

export interface ValidationFairnessSubgroup {
  subgroup: string;
  n: number;
  n_actual_good?: number;
  n_actual_default?: number;
  share: number;
  low_sample_warning: boolean;
  low_default_count_warning?: boolean;
  observed_default_rate: number;
  observed_default_rate_ci95?: [number, number] | null;
  approval_rate: number;
  approval_rate_ci95?: [number, number] | null;
  denial_rate: number;
  escalation_rate: number | null;
  false_approval_rate: number | null;
  false_approval_rate_ci95?: [number, number] | null;
  default_recall_tpr: number | null;
  false_positive_rate_default?: number | null;
  non_approval_rate_on_good?: number | null;
  brier_score: number;
  ece?: number;
  mean_predicted_default_prob?: number;
  calibration_bias_pred_minus_obs?: number;
}

export interface ValidationFairnessAudit {
  limitations: string[];
  attributes: Record<
    string,
    {
      subgroups: ValidationFairnessSubgroup[];
      disparity_summary: {
        evaluated_subgroups_n_ge_100: number;
        evaluated_subgroups_def_ge_30?: number;
        small_sample_warnings_count?: number;
        approval_rate_gap: number | null;
        false_approval_rate_gap: number | null;
        default_recall_tpr_gap: number | null;
        false_positive_rate_gap?: number | null;
        brier_gap: number | null;
        ece_gap?: number | null;
      };
    }
  >;
}

export interface ValidationSplitStats {
  rows: number;
  share: number;
  unique_profiles: number;
  defaults: number;
  default_rate: number;
}

export interface ValidationReport {
  generated_at: string;
  duration_ms: number;
  scope_notice: string;
  measurement_status: string;
  dataset_inspection: ValidationDatasetInspection;
  metric_definitions?: Record<string, ValidationMetricDefinition>;
  models: ValidationModelResult[];
  model_comparisons?: Record<string, ValidationModelComparison>;
  escalation_coverage_tradeoffs: ValidationTradeoffRow[];
  fairness_audit: Record<string, ValidationFairnessAudit>;
  reproducibility: {
    seed: number;
    bootstrap_resamples?: number;
    dataset_sha256: string;
    split_summary: {
      seed: number;
      method: string;
      stratification_rule?: string;
      total_rows: number;
      unique_behavioral_profiles: number;
      group_size_distribution?: {
        singleton_groups: number;
        multi_row_groups: number;
        max_group_size: number;
        top_5_group_sizes: number[];
      };
      conflicting_target_19_feature_groups?: {
        total_groups: number;
        total_rows: number;
        by_split_groups: Record<string, number>;
        by_split_rows: Record<string, number>;
      };
      cross_split_profile_overlap: {
        train_cal: number;
        train_test: number;
        cal_test: number;
      };
      splits: {
        train: ValidationSplitStats;
        calibration: ValidationSplitStats;
        test: ValidationSplitStats;
      };
    };
    primary_features_19: string[];
    derived_features: string[];
    excluded_identifier: string;
    fairness_only_attributes: string[];
    frozen_model_configs?: Record<string, Record<string, unknown>>;
    preprocessing: Record<string, unknown>;
    isolation_verified: {
      trustchain_engine_modified: boolean;
      core_weights_or_policies_altered: boolean;
      audit_chain_touched: boolean;
    };
  };
  markdown_report: string;
}

export interface ValidationInspectResponse {
  inspection: ValidationDatasetInspection;
  experiment_plan: {
    seed: number;
    split_ratio: string;
    behavioral_features: string[];
    derived_features: string[];
    excluded_columns: string[];
    fairness_only_columns: string[];
    models_to_compare: string[];
    isolation_note: string;
  };
  scope_notice: string;
  cached_report: ValidationReport | null;
}
