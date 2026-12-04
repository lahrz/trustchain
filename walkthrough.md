# Security Summary

TrustChain AI enforces two-tier access separation so hackathon evaluators and auditors can inspect traces, run counterfactuals, validate audit chains, and run the isolated Validation Lab without a login barrier while protecting state-mutating endpoints behind `OperatorAccessManager` Bearer authentication.

## Hardening & Dependency Ledger

- **Dependency Audit (`bun audit --json`)**: Observed `0` known advisories (`{}`) across the installed JavaScript dependency tree (`@google/genai`, `express`, `vite`, `react`, `motion`, `tailwindcss`). Python modules (`trustchain_proj_d400663e.py`, `server/python_bridge.py`, `server/validation_lab.py`) use exclusively the Python 3 standard library.
- **Authentication & Secret Management (`server/security.ts`)**:
  - Passphrases are never logged or stored in plaintext; credentials use `crypto.scryptSync` with a unique 16-byte random salt and constant-time verification via `crypto.timingSafeEqual`.
  - `POST /api/access/setup` permits one-time interactive passphrase claim (`>= 8` characters, saved atomically with mode `0600`) only while unconfigured, permanently returning `403` once configured via file or `TRUSTCHAIN_ADMIN_PASSWORD`.
  - Bearer tokens carry `iat`, `exp`, and `jti`, signed via `HMAC-SHA256` (`TRUSTCHAIN_SESSION_SECRET` or ephemeral 32-byte server secret), kept strictly in frontend runtime memory (`src/api/client.ts`) rather than `localStorage`/`sessionStorage`, and support immediate server-side revocation (`POST /api/access/lock`) inside an expiry-pruned revocation map.
- **Proxy-Aware Bounded Rate Limiting & CORS (`server.ts`, `server/security.ts`)**:
  - `app.set('trust proxy', 1)` ensures `X-Forwarded-For` client IPs behind Cloud Run/reverse proxies are tracked independently without cross-client rate-limit collisions.
  - `SlidingWindowRateLimiter` bounds auth (`20 req/min`), heavy analytics (`15 req/min`), and general `/api/*` bursts (`300 req/min`), pruning stale windows and capping tracked keys (`MAX_BUCKETS = 10_000`).
  - Foreign cross-origin `/api/*` requests fail closed with `403 CORS_ORIGIN_DENIED`; responses include `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Cache-Control: no-store` on `/api/*`, and disabled `X-Powered-By`.
- **Input Shape & Subprocess Boundaries (`server.ts`, `server/python_bridge.py`)**:
  - Rejects non-object/array payloads on `POST /api/decide` (`observations`, `context`), `POST /api/cases/:caseId/counterfactuals` (`feature_overrides`), `POST /api/verify-log` (`entries`, `jsonl_text`), and invalid integer seeds on `POST /api/validation/run`.
  - Malformed JSONL audit inputs return HTTP `400` rather than opaque server exceptions, and `PythonBridge.call()` enforces `30,000ms` standard / `120,000ms` heavy-job execution timeouts.
  - Complete backup restoration (`POST /api/state/import`) validates schema and SHA-256 chain continuity on an isolated instance prior to replacing persisted files (`bridge_state.json`, `bridge_audit.jsonl`, `bridge_extras.json`).
- **Remaining Scope Notes**: Intended for single-node hackathon/audit evaluation; regulated multi-tenant deployment requires OIDC/SSO federation, PostgreSQL + WORM object storage, and cryptographic mTLS/JWS signatures on external data feeds.

---

## PoC Verification

All verification commands below were executed cleanly against the final workspace state:

1. **Dependency Vulnerability Scan**
   ```bash
   bun audit --json
   ```
   - Outcome: Exit `0`, output `{}` (`0` vulnerabilities reported).

2. **Core Python Decision Engine Suite (16 tests)**
   ```bash
   python3 -m unittest -v public/assets/aistudio/trustchain_proj_d400663e.py
   ```
   - Outcome: `Ran 16 tests in 2.818s — OK` (covers clean approvals, same-source duplicate collapse, missing info variance widening, sanctions `P-001` hard deny, `P-006` blocking policy, SHA-256 tamper detection, deterministic snapshot replay, causal attribution, and calibration improvement).

3. **Python Bridge & Governance Regression Suite (11 tests)**
   ```bash
   python3 -m unittest -v tests/trustchain_regression.py
   ```
   - Outcome: `Ran 11 tests in 1.366s — OK` (covers complete `trustchain.backup.v1` vs partial import tamper rejection, non-mutating counterfactuals & 9-probe robustness, malformed JSONL & invalid payload guards, model versioning & historical trace preservation, logit contribution reconciliation, and simulation confusion matrix diagnostics).

4. **Express API, Auth, CORS, Proxy Rate Limiting, Persistence, Replay & Scenario E E2E Suite (2 subtests)**
   ```bash
   node --test tests/api_auth.test.mjs
   ```
   - Outcome: `2 pass, 0 fail (duration 8950.65ms)`:
     - Verified public read/showcase/counterfactual/Validation Lab endpoints work with zero startup login wall while unauthenticated mutations return `401`.
     - Verified `TRUSTCHAIN_ADMIN_PASSWORD` claim lockout (`403`), wrong-passphrase `401`, rate-limit `429` isolation across `X-Forwarded-For` proxy IPs, foreign CORS `403`, token revocation `401`, cross-restart persistence (`engine_version`, `model_registry`, SHA-256 chain), post-outcome historical `CLEAN-001` & `DEMO-001` deterministic HTTP replay (`ok: true`), array/malformed-JSONL `400` rejections, and Scenario E canonical JSONL tamper detection (`first_bad_seq: 1`, live ledger preserved `ok: true`).

5. **Production Bundle & TypeScript Static Check**
   - `compile_applet` (`npm run build` / Vite): `Build succeeded - the applet is compiled`
   - `lint_applet` (`tsc --noEmit`): `Linting completed successfully` (`0` errors)

6. **Isolated Real-World Validation Lab Suite (6 tests — frozen `server/validation_lab.py`)**
   ```bash
   python3 -m unittest -v tests/test_validation_lab.py
   ```
   - Outcome: `Ran 6 tests in 104.373s — OK` (verifies zero ID/demographic leakage, grouped 70/15/15 split integrity, held-out test invariance under feature/label mutation, exact PR-AUC/ROC-AUC/FAR/fairness math, 1,000-bootstrap CIs, and zero side effects on `TrustChainEngine`).
