# TrustChain AI — Security Architecture & Verification Scope

## 1. Non-Blocking Two-Tier Access Model (`OperatorAccessManager`)

To avoid blocking evaluator demonstrations while still enforcing strict defense over state-mutating operations, TrustChain AI partitions HTTP routes into two tiers (`server/security.ts`):

1. **Public Read & Sandbox Showcase Tier**: Evaluators can view dashboards, trace graphs, compare traces, run non-mutating counterfactuals/robustness checks, inspect the isolated Validation Lab, run the 800-loan simulation, verify SHA-256 audit chains, and export backups immediately with **zero startup password barrier**.
2. **Operator-Protected Mutation Tier**: Creating arbitrary decisions (`POST /api/decide`), recording outcome learning (`POST /api/cases/:caseId/outcome`), editing configuration (`POST /api/config`), resetting engine state (`POST /api/reset`), restoring backups (`POST /api/state/import`), and running internal self-tests (`POST /api/selftest`) require `Authorization: Bearer <token>`.

### Credential & Token Cryptography
- **Passphrase Hashing**: Stored hashed with `crypto.scryptSync` and a unique 16-byte random salt per credential record; validated in constant time with `crypto.timingSafeEqual`. Never logged or written in plaintext.
- **Deployment Modes**:
  - **Managed Env Mode**: Setting `TRUSTCHAIN_ADMIN_PASSWORD` enables environment-managed operator credentials and permanently blocks `/api/access/setup` (`403`).
  - **Interactive Claim Mode** (Hackathon/Dev default): Starts unconfigured (`operator_auth.json` absent). The first operator sets a passphrase (`>= 8` chars) once via `/api/access/setup`, saved atomically with `0600` file permissions. Any duplicate `/api/access/setup` fails with `403`.
- **Stateless Signed Tokens & Bounded Revocation**: Tokens are base64url JSON payloads signed with `HMAC-SHA256` (`TRUSTCHAIN_SESSION_SECRET` or ephemeral 32-byte key) carrying `iat`, `exp`, and unique `jti`. Locking revokes `jti` immediately inside an expiry-pruned revocation map. Tokens are kept strictly in React runtime memory (`src/api/client.ts`) and never written to browser storage.

---

## 2. Transport, Proxy Rate Limiting, CORS & Validation Hardening

- **Proxy-Aware Client IP Resolution**: `app.set('trust proxy', 1)` ensures per-IP rate limiting reflects real `X-Forwarded-For` client addresses behind reverse proxies (such as Cloud Run) rather than collapsing users onto one proxy IP.
- **Bounded Sliding-Window Rate Limiting**:
  - Auth endpoints (`/api/access/setup`, `/api/access/unlock`): `20 req / 60s` per IP (`429`).
  - Heavy analytics (`/api/simulate`, `/api/validation/run`): `15 req / 60s` per IP (`429`).
  - General API burst (`/api/*`): `300 req / 60s` per IP (`429`).
  - Expired buckets prune automatically and total tracked keys are capped (`MAX_BUCKETS = 10,000`) to prevent unbounded memory growth.
- **Strict CORS & Security Headers**: Foreign cross-origin `/api/*` requests fail with `403 CORS_ORIGIN_DENIED`. Responses carry `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, disable `X-Powered-By`, and enforce `Cache-Control: no-store` on `/api/*`.
- **Input & Bridge Safety**:
  - Strict JSON object/array boundary checks on `/api/decide` (`observations`, `context`), `/api/cases/:caseId/counterfactuals` (`feature_overrides`), `/api/verify-log` (`entries`, `jsonl_text`), and `/api/validation/run` (`seed`), plus NaN/negative/malformed JSONL guards in Python.
  - Per-call timeouts on `PythonBridge.call()` (`30s` standard, `120s` heavy workloads) prevent stalled child processes from hanging HTTP handlers.
  - `import_state()` verifies backup structure, cross-checks `audit_log` vs `audit_log_jsonl`, and validates the entire SHA-256 hash chain on a staged instance before replacing active memory or disk state.

---

## 3. Honest Security Scope & Production Checklist

When transitioning from single-node demonstration to regulated multi-tenant deployment:
1. Supply managed secrets (`TRUSTCHAIN_ADMIN_PASSWORD`, `TRUSTCHAIN_SESSION_SECRET`) via a secrets vault rather than interactive setup.
2. Migrate local JSON/JSONL persistence to ACID PostgreSQL + append-only Object Lock / WORM audit storage.
3. Require JWS/mTLS signatures from external bureau and KYC feeds so verification tiers represent cryptographic provider attestation.
4. Add OIDC/SSO identity Federation with granular RBAC (`auditor`, `underwriter`, `ml_engineer`, `admin`).
