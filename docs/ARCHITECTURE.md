# TrustChain AI — Technical Architecture & Design Dossier

## 1. Problem Statement & Motivation

In automated underwriting and regulated AI risk workflows, conventional pipelines conflate four separate concerns into one opaque score:
1. **Predictive likelihood** vs. **input evidence quality** (staleness, same-source duplication, cross-source disagreement).
2. **Statistical risk propensity** vs. **hard compliance gates** (sanctions blocks, identity verification, ceiling rules).
3. **Model adaptation** vs. **historical auditability** (after retraining or online updates, standard logs cannot replay prior decisions cleanly).
4. **Point accuracy** vs. **certainty hygiene** (presenting high confidence when critical features are missing or sources contradict).

**TrustChain AI (`SNH-AI-05`)** addresses these gaps through an end-to-end self-auditing architecture where every recommendation produces a cryptographically verifiable ledger entry, an interactive provenance graph, four distinct certainty metrics, non-mutating remediation paths, and an isolated real-world benchmark lab.

---

## 2. System Architecture Diagram

```
+-------------------------------------------------------------------------+
| React 19 + TypeScript + Tailwind CSS v4 SPA (src/)                      |
|  - Command Centre (DashboardView)                                       |
|  - Decision Workbench + Search/Pagination + Trace Compare Modal         |
|  - Trace Inspector (Audit Card, Counterfactuals, 9-Probe Robustness,    |
|    Reasoning Path, Interactive SVG Evidence Graph, Markdown/JSON Export)|
|  - Live 6-Scenario Cockpit (AccountabilityTourView: Scenarios A–F)      |
|  - Real-World Validation Lab (ValidationLabView — UCI Taiwan 2005)      |
|  - 800-Loan Synthetic Simulation + Confusion Matrix + Tradeoffs         |
|  - Governance Workspace (Model Registry, Audit Log & Backups, Config)   |
+------------------------------------+------------------------------------+
                                     | HTTP JSON (/api/*)
                                     v
+-------------------------------------------------------------------------+
| Express Server & Security Layer (server.ts + server/security.ts)        |
|  - Proxy Trust (`trust proxy = 1`) for accurate per-client IP limits    |
|  - Security Headers (`nosniff`, `Referrer-Policy`, `no-store` on `/api`)|
|  - Strict CORS Allowlist (foreign origins -> 403)                       |
|  - Bounded Sliding-Window Rate Limiter across API/Mutation/Analytics    |
|  - Password-Free Public Demo Access (`auth_required: false`)            |
|  - ReadCache (5s TTL on `/api/meta`, invalidated on every state write)  |
|  - PythonBridge Timeout Guards (`30s` standard, `120s` heavy analytics) |
+------------------------------------+------------------------------------+
                                     | Persistent JSON-over-stdin/stdout
                                     v
+----------------------+----------------------------+---------------------+
| Python Bridge (server/python_bridge.py)           | Validation Harness  |
|  - Evidence Quality & Deduplication Engine        | (validation_lab.py) |
|  - 4-Layer Certainty & Logit Reconciliation       |  - Strictly ISOLATED|
|  - Non-Mutating Counterfactual Simulator          |  - 19 behavior feats|
|  - Deterministic 9-Probe Robustness Analyzer      |  - 70/15/15 grouped |
|  - Model Governance Registry & Sim Diagnostics    |  - GBDT (28 trees)  |
|  - Complete Backup (trustchain.backup.v1)         |  - LogReg & Adapter |
+----------------------+----------------------------+  - 1000-boot CIs    |
                       | Direct module import          - Post-hoc fairness|
                       v                            +---------------------+
+-------------------------------------------------------------------------+
| Core Decision Engine (public/assets/aistudio/trustchain_proj_d400663e.py)
|  - Source reliability priors & exponential temporal freshness decay     |
|  - Same-source deduplication & tolerance-aware conflict detection       |
|  - Missing-data variance propagation -> 80% [p_lo, p_hi] interval floor |
|  - Two-stage split: calibrated risk score -> hard policy gates (P-001..7)|
|  - Outcome feedback: causal leave-one-source-out attribution + updates  |
|  - SHA-256 canonical hash-linked AuditLog + deterministic replay digest |
+-------------------------------------------------------------------------+
```

---

## 3. Decision & Audit Data-Flow

1. **Evidence Ingestion**: Inputs arrive as timestamped source-tagged observations `{obs_id, feature, value, source, age_days}`.
2. **Temporal Freshness & Deduplication**: Freshness decays exponentially `0.5^(age_days / halflife_days)`. Repeated `(feature, source)` claims collapse to the highest `eff_reliability` entry so duplicated feeds cannot inflate weight (`TRUSTED` / `DISCOUNTED` / `FLAGGED`).
3. **Conflict Detection & Resolution**: Cross-source discrepancies exceeding feature tolerances create structured `SOURCE_DISAGREEMENT` records. Numeric features aggregate weighted by reliability while boolean compliance flags fail conservative (`True` for sanctions, `False` for verification); raw conflicting inputs remain in the Evidence Graph.
4. **Uncertainty Propagation & Calibration**: Log-odds evidence contributions sum with `bias`; missing features add `missing_var` to `logit_sd`, shrinking extreme logits and calibrating `[p_lo, p_hi]` (80% uncertainty band) alongside `p_good`.
5. **Two-Stage Governance (`model_action` vs `action`)**:
   - **Stage 1 (Model Lean)**: Evaluates `p_good` against `deny_thr`, `approve_thr`, and pessimistic `p_lo_floor`.
   - **Stage 2 (Policy Guardrails `P-001..P-007`)**: Enforces deterministic compliance checks (e.g., `P-001` Sanctions `DENY`, `P-003` Unverified Identity `ESCALATE`, `P-004` Exposure Ceiling `ESCALATE`, `P-006` Critical Conflict Escalation `blocks_deny=True`).
6. **Four-Layer Certainty Separation**:
   - *Predictive Confidence*: Calibrated `p(good)` & 80% uncertainty band `[p_lo, p_hi]`.
   - *Evidence Reliability*: Source `eff_reliability` & temporal freshness share.
   - *Policy Rule Certainty*: `1.000` only denotes deterministic firing of a hard policy rule—never repayment certainty.
   - *Decision Certainty*: Threshold distance separated explicitly from statistical propensity.
7. **Immutable Ledger & Deterministic Replay**: Each event serializes canonically (`tc.canon`) into SHA-256 chained JSONL records (`prev_hash -> hash`). Traces embed full `model_snapshot`, `config_snapshot`, and `replay_digest`, enabling byte-identical verification across version upgrades.
8. **Closed-Loop Outcome Learning**: Recording `GOOD`/`DEFAULT` runs heuristic log-odds decomposition + causal leave-one-source-out ablation, updates Beta source reliabilities, feature weights, and Platt `(cal_a, cal_b)`, increments `engine_version`, and logs a new immutable entry in `model_registry`.

---

## 4. Real-World Validation Lab Methodology (`server/validation_lab.py`)

To benchmark prediction and escalation calibration cleanly **without modifying `TrustChainEngine`**, `validation_lab.py` executes an isolated retrospective study on UCI Taiwan Credit Card Default (2005, `30,000 × 25`, 22.12% default rate):
- **Leakage Controls**: `ID` excluded; demographic attributes (`SEX`, `AGE`, `MARRIAGE`, `EDUCATION`) quarantined solely for post-hoc fairness; only the **19 behavioral/financial features** enter primary modeling.
- **Duplicate Group Isolation**: Exact 19-feature duplicate profiles (`29,183` unique profiles; `134` multi-row groups; `817` extra duplicate rows; `85` groups spanning `806` rows with conflicting 0/1 labels, with `19` groups / `167` rows in Test) are kept atomic across **70/15/15 grouped stratified splits** (`train=20,981`, `calibration=4,480`, `test=4,539`, `seed=42`, `0` cross-split profile overlap).
- **Models & Calibrated Evaluation**: Compares Majority Baseline, L2 Logistic Regression, Histogram GBDT (`n_trees=28`), and TrustChain's isolated 19-feature behavioral adapter with Platt calibration fit strictly on Calibration and 1,000-resample paired bootstrap 95% CIs computed once on locked Test.
- **Measured Honesty**: Histogram GBDT (`28` trees) leads pure statistical ranking (`PR-AUC 0.5804`, `ROC-AUC 0.7979`, `Brier 0.1299`, `78.61%` overall binary accuracy, `15.70%` binary false positive rate). L2 Logistic Regression achieves `PR-AUC 0.5654`, `ROC-AUC 0.7871`, `Brier 0.1323`, `80.41%` overall binary accuracy, `12.23%` binary false positive rate. TrustChain's isolated adapter (`PR-AUC 0.5517`, `ROC-AUC 0.7790`, `Brier 0.1342`, `80.33%` overall binary population accuracy across all `4,539` test records = `(526+3,120)/4,539`, `11.89%` binary false positive rate = `421/3,541`) trades unconstrained tree capacity for additive log-odds explainability and 3-way uncertainty escalation: across the `3,688` covered automated decisions (`81.25%` coverage: `3,217` approved with `366` defaults = `11.38%` approved-case default rate; `471` denied with `335` true defaults), automated-decision accuracy is `86.39%` (`(2,851+335)/3,688`), while the remaining `851` escalated cases (`18.75%` of test: `554` good, `297` defaults) show a `34.90%` observed default rate within the escalated cohort (`297/851`, `1.59x` the `21.99%` test base rate) and represent a `29.76%` share of all test defaults captured by escalation (`297/998`).

---

## 5. Persistence, Backup Boundaries & Production Roadmap

| Aspect | Currently Implemented Scope | Planned Production Extensions |
|---|---|---|
| State Persistence | Atomic local JSON/JSONL (`bridge_state.json`, `bridge_audit.jsonl`, `bridge_extras.json`) via temp-file + `os.replace()` | PostgreSQL + append-only Object Lock / WORM storage |
| Process Topology | Single Express server (`node server.ts`) + single long-lived `python3` stdio bridge with `30s`/`120s` timeouts, packaged in `Dockerfile` (`node:22-bookworm-slim` + `python3`) with structured HTTP `503` diagnostics if Python is missing | Horizontally scaled stateless FastAPI/gRPC workers behind queue |
| Evidence Authenticity | Declared source verification tiers + empirical Beta reliability updates | Cryptographic mTLS / JWS signatures verified per bureau/KYC webhook |
| Access Control | Password-free public hackathon demo (`auth_required: false`) + CORS/rate limits | Enterprise OIDC/SSO with role-scoped RBAC (`viewer`, `underwriter`, `auditor`, `admin`) |
| Domain Benchmark | Retrospective UCI Taiwan 2005 benchmark on isolated 19-feature adapter | Multi-region, contemporary real-world bureau calibration & drift monitoring |
