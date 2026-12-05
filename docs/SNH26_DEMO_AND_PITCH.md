# TrustChain AI — SNH'26 Live Judge Demo Guide (`SNH-AI-05`)

## 5-Minute End-to-End Live Demonstration Script

### 0:00 – 0:45 | Command Centre & Zero-Friction Launch
- Open the live app (`http://localhost:3000` or the deployed Cloud Run URL). Point out that judges and evaluators immediately explore dashboards, traces, counterfactuals, live outcome feedback, configuration, and the Real-World Validation Lab with **zero login, password, or passphrase prompts**.
- On **Dashboard**, highlight that TrustChain tracks decisions, policy override rate, mean epistemic uncertainty interval width, outcomes/Brier score, and live SHA-256 ledger health without mock telemetry.

### 0:45 – 2:15 | Live 6-Scenario Cockpit (Scenarios A–E in `Showcase`)
- Switch to **Showcase** and click **Run Scenarios A–E (Public Tour)**. Walk through live API results:
  1. **Scenario A (`CLEAN-001`)**: Corroborated feeds, zero conflicts, `100%` completeness, both Stage 1 `model_action` and Stage 2 `final_action` agree on `APPROVE`.
  2. **Scenario B (`DEMO-001`)**: Self-reported income (`$8,800`) and third-party score (`735`) disagree against `credit_bureau` (`655`) and `bank_statements` (`$4,300`), while `collateral_value` is absent. Stage 1 leans `APPROVE` (`p(good)=0.7861`, 80% CI `[0.53, 0.96]`), but Stage 2 `policy:P-006` overrides to `ESCALATE`. Show the **Four-Layer Certainty card** explaining that `Policy Rule Certainty = 1.000` only means rule `P-006` deterministically triggered—not borrower repayment certainty.
  3. **Scenario C (`SANC-002`)**: Clean financials paired with `sanctions_hit=True`. Stage 1 recommends `APPROVE`, while `policy:P-001` enforces deterministic `DENY`.
  4. **Scenario D (`DEMO-001` Non-Mutating Counterfactual Remediation)**: Dropping `third_party_scorer` and supplying verified `credit_score=730`, `income_monthly=7500`, `collateral_value=60000` flips the counterfactual scenario `ESCALATE -> APPROVE`, while `original_trace_mutated: false` and stored `DEMO-001` remains `ESCALATE`.
  5. **Scenario E (Ledger Verify & Non-Destructive Tamper Probe)**: Verifies authentic persisted entries (`ok: true`), submits an **in-memory cloned** copy with one altered payload field to `POST /api/verify-log` returning `ok: false` + exact `first_bad_seq`, and confirms live server ledger re-verifies `ok: true`.

### 2:15 – 3:30 | Interactive Trace Inspector & Evidence DAG (`Decisions`)
- Open **`DEMO-001`** in **Decisions**:
  - Show **11-step signature pipeline** + exact mathematical **Log-Odds Reconciliation** footer.
  - Inspect **Evidence Quality Intelligence** (correlated duplicate collapse, `TRUSTED`/`DISCOUNTED`/`FLAGGED`).
  - Open **Evidence Graph**, search/filter nodes, and click a node to highlight upstream provenance.
  - Open **Compare Traces** (`CLEAN-001` vs `DEMO-001`) to inspect exact per-feature contribution deltas.

### 3:30 – 4:15 | Closed-Loop Outcome Learning & Historical Replay (Scenario F)
- Return to **Showcase** and click **Execute Scenario F** directly (no unlock or passphrase required).
- Show `LEARN-SNH-001` receiving `DEFAULT` feedback -> causal leave-one-source-out blame + Beta reliability down-weighting -> engine advancing `v1 -> v2`, while historical `CLEAN-001` and `DEMO-001` preserve `model_version=1` with byte-identical `replay_digest` match (`ok: true`).

### 4:15 – 5:00 | Real-World Validation Lab & 800-Loan Simulation (`Validation` & `Simulation`)
- Switch to **Validation**: Show UCI Taiwan 2005 (`30,000 × 25`), strict 19-feature isolation (`SEX`/`AGE`/`MARRIAGE`/`EDUCATION` quarantined for post-hoc fairness only), zero duplicate-profile leakage across 70/15/15 grouped splits (`20,981` train / `4,480` cal / `4,539` test), paired 1,000-bootstrap CIs (`GBDT 28 trees` leads ranking at `ROC-AUC 0.7979` while `TrustChain Adapter` covers `81.25%` of test with `86.39%` automated accuracy vs. `80.33%` overall binary population accuracy and `11.89%` binary false positive rate, `11.38%` approved-case default rate [`366/3,217`], and escalates `851` loans = `18.75%` of test showing a `34.90%` observed default rate within the escalated cohort and a `29.76%` [`297/998`] share of all test defaults captured by escalation), and calibration curves.
- Briefly show **Simulation** (`800` synthetic loans approaching the oracle Bayes ceiling with full confusion matrix & threshold tradeoffs).
