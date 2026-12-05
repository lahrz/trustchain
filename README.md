# TrustChain AI — Self-Auditing AI Decision Engine (SNH'26 Edition)

**Problem Statement:** `SNH-AI-05` — Self-Auditing AI Decision Engine  
**Track:** AI (SpectoV National Hackathon 2026)  
**Access Mode:** Public, unauthenticated hackathon demonstration (`auth_required: false`, zero passwords/tokens) using synthetic demonstration data. **Do not use with real customer or sensitive financial data.**

TrustChain AI is an explainable, cryptographically auditable AI decision intelligence platform. Instead of hiding risk estimation, source reliability, missing data, and compliance checks behind a single score, TrustChain maintains strict provenance, separates statistical recommendations from deterministic policy overrides, tracks four distinct layers of certainty, supports non-mutating counterfactual remediation, attributes post-outcome errors back to individual sources, and enforces tamper-evident SHA-256 hash chaining with exact historical replay.

---

## Key Differentiators & Implemented Capabilities

- **Multi-Source Evidence Quality & Lineage (`server/python_bridge.py` + `trustchain_proj_d400663e.py`)**:
  - Collapses correlated duplicate `(feature, source)` claims (`TRUSTED` / `DISCOUNTED` / `FLAGGED`), applies exponential temporal staleness decay (`halflife_days`), tracks 4 verification tiers (`INDEPENDENTLY_VERIFIED`, `EXTERNAL_ESTIMATE`, `SELF_REPORTED_CLAIM`, `UNVERIFIED_SOURCE`), and preserves all cross-source conflicts inside an interactive SVG **Evidence Graph**.
- **Two-Stage Governance & Four-Layer Certainty Disambiguation**:
  - Explicitly separates **Stage 1 (`model_action`)** from **Stage 2 (`action`, e.g. `policy:P-001..P-007`)** and distinguishes **Predictive Confidence (`p(good)`, 80% `[p_lo, p_hi]`)**, **Evidence Reliability**, **Policy Rule Certainty (`1.000` rule trigger)**, and **Decision Certainty**.
- **Non-Mutating Counterfactuals & 9-Probe Bounded Robustness**:
  - Evaluates source omissions, policy clearance, and verified feature remediation (`POST /api/cases/:caseId/counterfactuals`) with explicit `original_trace_mutated: false` proof, plus a 9-probe sensitivity sweep quantifying `p_good_spread` and `STABLE`/`SENSITIVE` flip risk.
- **Interactive 6-Scenario Showcase Cockpit (Scenarios A–F)**:
  - Live one-click demonstration across Clean Evidence (`CLEAN-001`), Conflicting Evidence Escalation (`DEMO-001`), Sanctions Override (`SANC-002`), Counterfactual Remediation (`ESCALATE -> APPROVE`), Non-Destructive In-Memory Tamper Probe (`POST /api/verify-log`), and Password-Free Outcome Learning with Historical Replay Preservation.
- **Isolated Real-World Validation Lab (`server/validation_lab.py` + `src/components/ValidationLabView.tsx`)**:
  - Retrospective validation on UCI Taiwan Credit Card Default (`30,000 × 25`, seed `42`, grouped stratified `70/15/15` splits) using strictly 19 behavioral/financial features while quarantining `SEX`, `AGE`, `MARRIAGE`, `EDUCATION` for post-hoc fairness auditing with 1,000-resample bootstrap 95% CIs and zero modifications to `TrustChainEngine`.
- **Tamper-Evident Ledger, Complete Backups & Demo Hardening (`server/security.ts`)**:
  - SHA-256 hash-linked canonical JSONL ledger, deterministic `replay_digest` recomputation across model versions, `trustchain.backup.v1` verified export/import, zero-login public hackathon demo access, proxy-aware (`trust proxy = 1`) sliding-window rate limits across all API/mutation/analytics endpoints, strict CORS, security headers, strict payload validation, and Express-to-Python timeout guards.

---

## Quick Start

### Prerequisites
- Node.js 20+
- Python 3.10+ (standard library only — zero external packages needed)

### Run & Test
```bash
npm install
npm run dev     # Starts Express + Vite dev server on http://localhost:3000
npm run lint    # TypeScript type-checking (tsc --noEmit)
npm run build   # Production Vite bundle -> dist/
npm test        # Core engine + bridge regression + validation lab + Node API/auth E2E suites
npm start       # Production server (NODE_ENV=production node server.ts)
```

### Zero-Config Deployment (Cloud Run / Production)
- **No environment-variable configuration or secrets are required** (`auth_required: false`).
- **Dual Runtime Architecture (Node.js 22 + Python 3)**: `server.ts` executes `server/python_bridge.py` (`public/assets/aistudio/trustchain_proj_d400663e.py` + `server/validation_lab.py`) over stdin/stdout. Standard Node-only buildpacks or static-only preview hosts lack `python3` or Express routing and will return HTTP `503 Service Unavailable` on `/api/*`. Use the included `Dockerfile` (`node:22-bookworm-slim` + `python3`) for Cloud Run or container deployments.
- The server automatically uses the platform-provided `PORT` (default `3000`, bound to `0.0.0.0`), persists runtime session state in the platform's writable temporary directory (`os.tmpdir()/trustchain_out`), checks Python bridge availability at `GET /api/health` (`python_available`), and enforces built-in CORS allowlisting (`Host` / `X-Forwarded-Host` / localhost / platform `APP_URL`) and sliding-window rate limits (`300/min` API burst, `60/min` demo mutations, `15/min` heavy analytics).

Build and start in production:
```bash
npm run build   # Builds frontend bundle into dist/
npm start       # Runs node server.ts serving dist/ + /api/* on platform PORT
```
Or build the container image directly:
```bash
docker build -t trustchain-ai .
docker run -p 8080:8080 -e PORT=8080 trustchain-ai
```

---

## Documentation Index
- `docs/ARCHITECTURE.md` — System & data-flow diagrams, mathematical uncertainty/policy contracts, Validation Lab scope, and scaling roadmap
- `docs/API.md` — Full REST endpoint reference, password-free demo routes, rate limits, and validation schemas
- `docs/SECURITY.md` — Public demo security posture, proxy rate limiting, CORS, input guards, and production hardening checklist
- `docs/SNH26_DEMO_AND_PITCH.md` — 5-minute live judge walkthrough script covering Scenarios A–F, Trace Inspector, Validation Lab, and Simulation
