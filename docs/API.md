# TrustChain AI — HTTP API Reference

All endpoints return structured JSON envelopes (`{ "ok": true, "data": ... }` on success, or `{ "ok": false, "code"?: string, "error": string }` on error). All demo routes are openly accessible for hackathon judging (`auth_required: false`) under strict CORS, input validation, and sliding-window rate limiting.

---

## 1. Health, Read, Showcase & Validation Lab Endpoints

| Method | Endpoint | Description | Rate Limit / Cache |
|---|---|---|---|
| `GET` | `/api/health` | Runtime liveness, `demo_mode: "public"`, `auth_required: false`, Python bridge status, uptime, RSS memory, and `ReadCache` counters. | API burst (`300/min`) |
| `GET` | `/api/meta` | Full engine snapshot: `engine_version`, specs, active config, `model_registry`, `dashboard` KPIs, `cases`, `metrics`, and `log_verify`. | 5s `ReadCache` (auto-invalidated on write) |
| `GET` | `/api/cases` | Paginated & searchable case list (`?page=1&page_size=10&q=&action=ALL&has_outcome=ALL&has_conflict=ALL`). | API burst |
| `GET` | `/api/cases/compare` | Side-by-side comparison (`?case_a=CLEAN-001&case_b=SANC-002`) with per-feature resolved values & log-odds contribution deltas. | API burst |
| `GET` | `/api/cases/:caseId` | Full decision trace, Mermaid/JSON evidence graph, quality breakdown, policy explanations, and exact logit reconciliation. | API burst |
| `POST` | `/api/cases/:caseId/counterfactuals` | Non-mutating what-if simulation (`{ omit_sources?, feature_overrides?, add_observations? }`). Sets `original_trace_mutated: false`. | API burst |
| `POST` | `/api/cases/:caseId/robustness` | Deterministic 9-probe bounded sensitivity sweep returning `STABLE`/`SENSITIVE`, flip counts, and `p_good_spread`. | API burst |
| `POST` | `/api/cases/:caseId/replay` | Re-runs `tc.evaluate()` on trace's frozen snapshots and verifies cryptographic `replay_digest` match. | API burst |
| `POST` | `/api/upstream` | Returns upstream causal lineage node IDs inside the evidence DAG (`{ case_id, node_id, source? }`). | API burst |
| `POST` | `/api/demo/showcase` | Seeds the 3 hackathon contrast cases (`CLEAN-001`, `SANC-002`, `DEMO-001`) idempotently. | Invalidates `ReadCache` |
| `POST` | `/api/demo` | Evaluates one preset demo scenario (`{ case_id: "DEMO-001" }`), appending suffix if already present. | Invalidates `ReadCache` |
| `POST` | `/api/world-case` | Generates a synthetic borrower case `{ seed? }` without storing it in engine state. | API burst |
| `POST` | `/api/simulate` | Runs multi-loan synthetic benchmark (`{ n: 800, seed: 7, batch: 25 }`) with confusion matrix & threshold tradeoffs. | `15/min` per IP (`120s` timeout) |
| `GET` | `/api/simulate/cases/:caseId` | Fetches trace & analysis for any simulated loan (`C00000`, etc.). | API burst |
| `GET` | `/api/validation/inspect` | Inspects the UCI Taiwan 2005 benchmark dataset (`30,000 × 25`), anomaly counts, and returns cached report if matched by SHA-256. | API burst |
| `POST` | `/api/validation/run` | Executes the isolated 19-feature grouped 70/15/15 benchmark (`{ seed: 42 }`, integer `0..999999`) with bootstrap CIs & fairness audit. Never mutates `TrustChainEngine`. | `15/min` per IP (`120s` timeout) |
| `POST` | `/api/verify-log` | Independently validates SHA-256 hash linkage of supplied `entries`, `jsonl_text`, or live persisted log. Malformed JSONL/shapes return `400`. | API burst |
| `GET` | `/api/state/export` | Downloads partial engine JSON, audit JSONL, and `trustchain.backup.v1` verified bundle. | API burst |

---

## 2. Password-Free Demo Mutating & Governance Endpoints

All state-mutating endpoints below require **no authentication** for this public hackathon demonstration (synthetic demo data only—do not submit real customer or sensitive financial data), invalidate `ReadCache` immediately, enforce strict input validation, and use a built-in `60/min` per-IP sliding-window rate limit.

| Method | Endpoint | Body | Description |
|---|---|---|---|
| `POST` | `/api/decide` | `{ case_id, observations, context? }` | Validates array/dict shapes, evaluates synthetic borrower evidence, and commits a new decision trace + audit log entry. |
| `POST` | `/api/cases/:caseId/outcome` | `{ actual_good: boolean, notes? }` | Records ground-truth outcome, triggers attribution/learning update, increments `engine_version`, and appends to Model Governance Registry. |
| `POST` | `/api/config` | `{ config: { ... } }` | Validates and applies policy/threshold/learning hyperparameters (`0 <= deny_thr < p_lo_floor <= approve_thr <= 1`). |
| `POST` | `/api/reset` | `{ keep_config?: boolean }` | Resets active engine state, traces, and disk persistence back to Model v1 priors. |
| `POST` | `/api/state/import` | `{ state, audit_log_jsonl? }` | Restores `trustchain.backup.v1` or partial JSON after staged schema & SHA-256 verification; rejects tampering with `400`. |
| `POST` | `/api/selftest` | — | Executes all 16 core engine unit tests inside the active Python environment (`120s` timeout). |
