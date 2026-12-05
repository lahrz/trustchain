# TrustChain AI — Public Hackathon Demo Verification Summary

TrustChain AI is a **public, unauthenticated hackathon demonstration** (`demo_mode: "public"`, `auth_required: false`) using synthetic demonstration data. **Do not use with real customer or sensitive financial data.** Anyone with the application URL can evaluate decisions, inspect provenance graphs, run counterfactuals and simulations, submit outcome feedback, execute self-tests, and run the isolated Validation Lab with zero login, password, passphrase, or token requirements.

## Preserved Safeguards & Dependency Ledger

- **No Authentication Barriers or Env Prompts (`server.ts`, `server/security.ts`, `.env.example`, `src/`)**: All login, passphrase, token, and manual environment-variable configuration requirements have been removed. Safe internal defaults handle CORS, built-in rate limits, and platform temporary writable persistence (`os.tmpdir()/trustchain_out`). No default passwords or hidden logins exist.
- **Proxy-Aware Bounded Rate Limiting & CORS (`server.ts`, `server/security.ts`)**:
  - `app.set('trust proxy', 1)` ensures `X-Forwarded-For` client IPs behind Cloud Run/reverse proxies are tracked independently without cross-client rate-limit collisions.
  - `SlidingWindowRateLimiter` bounds general `/api/*` bursts (`300 req/min`), state-mutating demo operations (`60 req/min`), and heavy analytics (`15 req/min`), pruning stale windows and capping tracked keys (`MAX_BUCKETS = 10,000`).
  - Foreign cross-origin `/api/*` requests fail closed with `403 CORS_ORIGIN_DENIED` while allowing same-host (`Host` / `X-Forwarded-Host`), localhost, and platform `APP_URL` requests. Responses attach `X-Content-Type-Options: nosniff`, `Referrer-Policy`, `Permissions-Policy`, `Cache-Control: no-store` on `/api/*`, and disable `X-Powered-By`.
- **Input Shape & Integrity Safeguards (`server.ts`, `server/python_bridge.py`)**:
  - Rejects invalid object/array/boolean/seed shapes across `/api/decide`, `/api/cases/:caseId/outcome`, `/api/cases/:caseId/counterfactuals`, `/api/verify-log`, `/api/config`, and `/api/validation/run`.
  - Enforces SHA-256 hash chaining on all audit records, validates backups on a staged instance before `/api/state/import`, and protects `PythonBridge.call()` with `30s` / `120s` execution timeouts.

---

## Verification Ledger

1. **Core Python Decision Engine Suite (`16` tests)**: `python3 -m unittest -v public/assets/aistudio/trustchain_proj_d400663e.py` — `16 ok`.
2. **Python Bridge & Governance Regression Suite (`11` tests)**: `python3 -m unittest -v tests/trustchain_regression.py` — `11 ok`.
3. **Isolated Real-World Validation Lab Suite (`6` tests)**: `python3 -m unittest -v tests/test_validation_lab.py` — `6 ok`.
4. **Express API, Public Demo Access, Security & Native `node server.ts` E2E Suite (`3` tests)**: `node --test tests/api_auth.test.mjs` — `3 pass, 0 fail`.
5. **TypeScript & Vite Production Build**: `npm run lint` (`tsc --noEmit`) and `npm run build` (`vite build`) pass cleanly.
