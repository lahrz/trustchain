# TrustChain AI — Security Architecture & Public Demo Scope

## 1. Public, Unauthenticated Hackathon Demonstration

TrustChain AI runs as a **public, passwordless hackathon demonstration** (`demo_mode: "public"`, `auth_required: false`) with zero required environment-variable configuration:

1. **Zero Login or Credential Requirements**: Anyone with the application URL can immediately evaluate synthetic cases (`POST /api/decide`), trigger showcase scenarios (`POST /api/demo/showcase`), record outcome learning (`POST /api/cases/:caseId/outcome`), update demo configuration (`POST /api/config`), run simulations/validation benchmarks, verify SHA-256 chains, reset/import/export demo state, and run self-tests (`POST /api/selftest`).
2. **Synthetic Data Only — Not for Real Customer Data**: All borrower cases, showcase feeds, and simulations use synthetic demonstration data. **Do not enter real customer PII or sensitive financial data** into this public demonstration.
3. **Safe Internal Defaults**: Runtime persistence uses the platform's writable temporary directory (`os.tmpdir()/trustchain_out`) automatically, and no secrets or environment-variable prompts are required to launch or deploy.

---

## 2. Preserved Security Protections (`server.ts`, `server/security.ts`)

Removing login and configuration friction preserves all runtime safeguards:

- **Proxy-Aware Client IP Resolution**: `app.set('trust proxy', 1)` ensures per-IP rate limiting reflects real `X-Forwarded-For` client addresses behind reverse proxies (such as Cloud Run) rather than collapsing users onto one proxy IP.
- **Bounded Sliding-Window Rate Limiting (Internal Defaults)**:
  - General API burst (`/api/*`): `300 req / 60s` per IP (`429`).
  - Public demo state-mutating endpoints (`/api/decide`, `/api/cases/:caseId/outcome`, `/api/config`, `/api/reset`, `/api/state/import`, `/api/selftest`): `60 req / 60s` per IP (`429`).
  - Heavy analytics (`/api/simulate`, `/api/validation/run`): `15 req / 60s` per IP (`429`).
  - Expired buckets prune automatically and total tracked keys are capped (`MAX_BUCKETS = 10,000`) to prevent unbounded memory growth.
- **Strict CORS & Security Headers**: Foreign cross-origin `/api/*` requests fail closed with `403 CORS_ORIGIN_DENIED` while allowing same-host (`Host` / `X-Forwarded-Host`), localhost, and platform `APP_URL` origins. Responses carry `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, disable `X-Powered-By`, and enforce `Cache-Control: no-store` on `/api/*`.
- **Input & Bridge Safety**:
  - Strict JSON object/array/boolean/seed boundary checks on `/api/decide`, `/api/cases/:caseId/outcome`, `/api/cases/:caseId/counterfactuals`, `/api/verify-log`, and `/api/validation/run`, plus finite numeric & threshold-order checks in `_validate_config_dict`.
  - Per-call timeouts on `PythonBridge.call()` (`30s` standard, `120s` heavy workloads) prevent stalled child processes from hanging HTTP handlers.
  - `import_state()` verifies backup structure, cross-checks `audit_log` vs `audit_log_jsonl`, and validates the entire SHA-256 hash chain on a staged instance before replacing active memory or temp storage.

---

## 3. Production Hardening Checklist (Post-Hackathon)

When transitioning from a public hackathon demonstration to a regulated financial deployment:
1. Enable OIDC/SSO identity federation with role-scoped RBAC (`viewer`, `underwriter`, `auditor`, `admin`).
2. Migrate temporary JSON/JSONL persistence to ACID PostgreSQL + append-only Object Lock / WORM audit storage.
3. Require JWS/mTLS signatures from external bureau and KYC feeds so verification tiers represent cryptographic provider attestation.
