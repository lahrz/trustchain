import type {
  AccessStatus,
  AuditEntry,
  CaseBundle,
  CaseComparison,
  CompleteBackup,
  Config,
  CounterfactualResult,
  EngineMeta,
  LogVerifyResult,
  ObservationInput,
  PaginatedCases,
  RobustnessResult,
  SelfTestResult,
  SimulationResult,
  SystemHealth,
  ValidationInspectResponse,
  ValidationReport,
} from '../types/trustchain';

export class ApiError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
  }
}

// Held strictly in JS memory (never written to localStorage/sessionStorage)
let operatorToken: string | null = null;
const authListeners = new Set<(err: ApiError) => void>();

export function setOperatorToken(token: string | null): void {
  operatorToken = token;
}

export function hasOperatorToken(): boolean {
  return Boolean(operatorToken);
}

export function onOperatorAuthRequired(listener: (err: ApiError) => void): () => void {
  authListeners.add(listener);
  return () => {
    authListeners.delete(listener);
  };
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const { headers: customHeaders, ...rest } = options || {};
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(operatorToken ? { Authorization: `Bearer ${operatorToken}` } : {}),
    ...(customHeaders as Record<string, string> | undefined),
  };

  const res = await fetch(url, {
    ...rest,
    headers,
  });

  const json = (await res.json()) as { ok?: boolean; data?: T; error?: string; code?: string };
  if (!res.ok || !json.ok) {
    const apiErr = new ApiError(json.error || `Request failed (${res.status})`, res.status, json.code);
    if (
      res.status === 401 ||
      (res.status === 403 &&
        (json.code === 'OPERATOR_AUTH_REQUIRED' ||
          json.code === 'OPERATOR_SETUP_REQUIRED' ||
          json.code === 'INVALID_OR_EXPIRED_TOKEN' ||
          json.code === 'INVALID_AUTH_SCHEME'))
    ) {
      if (json.code === 'INVALID_OR_EXPIRED_TOKEN') {
        operatorToken = null;
      }
      authListeners.forEach((cb) => cb(apiErr));
    }
    throw apiErr;
  }
  return json.data as T;
}

export const api = {
  getHealth: () => request<SystemHealth>('/api/health'),

  getAccessStatus: () => request<AccessStatus>('/api/access/status'),

  setupOperator: async (passphrase: string) => {
    const res = await request<{ token: string }>('/api/access/setup', {
      method: 'POST',
      body: JSON.stringify({ passphrase }),
    });
    operatorToken = res.token;
    return res;
  },

  unlockOperator: async (passphrase: string) => {
    const res = await request<{ token: string }>('/api/access/unlock', {
      method: 'POST',
      body: JSON.stringify({ passphrase }),
    });
    operatorToken = res.token;
    return res;
  },

  lockOperator: async () => {
    try {
      await request<{ locked: boolean }>('/api/access/lock', { method: 'POST' });
    } finally {
      operatorToken = null;
    }
  },

  getMeta: () => request<EngineMeta>('/api/meta'),

  listCases: (params: {
    page?: number;
    page_size?: number;
    q?: string;
    action?: string;
    has_outcome?: string;
    has_conflict?: string;
  } = {}) => {
    const sp = new URLSearchParams();
    if (params.page) sp.set('page', String(params.page));
    if (params.page_size) sp.set('page_size', String(params.page_size));
    if (params.q) sp.set('q', params.q);
    if (params.action) sp.set('action', params.action);
    if (params.has_outcome) sp.set('has_outcome', params.has_outcome);
    if (params.has_conflict) sp.set('has_conflict', params.has_conflict);
    const qs = sp.toString();
    return request<PaginatedCases>(`/api/cases${qs ? `?${qs}` : ''}`);
  },

  seedShowcase: () =>
    request<EngineMeta>('/api/demo/showcase', {
      method: 'POST',
    }),

  runDemoCase: (caseId = 'DEMO-001') =>
    request<CaseBundle>('/api/demo', {
      method: 'POST',
      body: JSON.stringify({ case_id: caseId }),
    }),

  generateWorldCase: (seed?: number) =>
    request<{ seed: number; observations: ObservationInput[]; actual_good: boolean }>('/api/world-case', {
      method: 'POST',
      body: JSON.stringify({ seed: seed ?? null }),
    }),

  decide: (caseId: string, observations: ObservationInput[], context: Record<string, unknown> = {}) =>
    request<CaseBundle>('/api/decide', {
      method: 'POST',
      body: JSON.stringify({ case_id: caseId, observations, context }),
    }),

  getCase: (caseId: string) => request<CaseBundle>(`/api/cases/${encodeURIComponent(caseId)}`),

  compareCases: (caseA: string, caseB: string) =>
    request<CaseComparison>(
      `/api/cases/compare?case_a=${encodeURIComponent(caseA)}&case_b=${encodeURIComponent(caseB)}`
    ),

  getCounterfactuals: (
    caseId: string,
    payload: {
      omit_sources?: string[];
      feature_overrides?: Record<string, number | boolean>;
      add_observations?: ObservationInput[];
    } = {}
  ) =>
    request<CounterfactualResult>(`/api/cases/${encodeURIComponent(caseId)}/counterfactuals`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getRobustness: (caseId: string) =>
    request<RobustnessResult>(`/api/cases/${encodeURIComponent(caseId)}/robustness`, {
      method: 'POST',
    }),

  recordOutcome: (caseId: string, actualGood: boolean, notes = '') =>
    request<CaseBundle>(`/api/cases/${encodeURIComponent(caseId)}/outcome`, {
      method: 'POST',
      body: JSON.stringify({ actual_good: actualGood, notes }),
    }),

  replayCheck: (caseId: string) =>
    request<{ case_id: string; ok: boolean; replay_digest: string; recomputed_digest: string }>(
      `/api/cases/${encodeURIComponent(caseId)}/replay`,
      { method: 'POST' }
    ),

  upstream: (caseId: string, nodeId: string, source: 'engine' | 'sim' = 'engine') =>
    request<{ case_id: string; node_id: string; upstream: string[] }>('/api/upstream', {
      method: 'POST',
      body: JSON.stringify({ case_id: caseId, node_id: nodeId, source }),
    }),

  simulate: (n = 800, seed = 7, batch = 25) =>
    request<SimulationResult>('/api/simulate', {
      method: 'POST',
      body: JSON.stringify({ n, seed, batch }),
    }),

  getSimCase: (caseId: string) => request<CaseBundle>(`/api/simulate/cases/${encodeURIComponent(caseId)}`),

  verifyLog: (payload: { entries?: AuditEntry[]; jsonl_text?: string }) =>
    request<LogVerifyResult>('/api/verify-log', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  selftest: () => request<SelfTestResult>('/api/selftest', { method: 'POST' }),

  updateConfig: (config: Config) =>
    request<{ config: Config }>('/api/config', {
      method: 'POST',
      body: JSON.stringify({ config }),
    }),

  resetEngine: (keepConfig = false) =>
    request<EngineMeta>('/api/reset', {
      method: 'POST',
      body: JSON.stringify({ keep_config: keepConfig }),
    }),

  exportState: () =>
    request<{
      state: Record<string, unknown>;
      audit_log_jsonl: string;
      complete_backup: CompleteBackup;
    }>('/api/state/export'),

  importState: (state: Record<string, unknown>, auditLogJsonl?: string | null) =>
    request<EngineMeta>('/api/state/import', {
      method: 'POST',
      body: JSON.stringify({
        state,
        ...(auditLogJsonl ? { audit_log_jsonl: auditLogJsonl } : {}),
      }),
    }),

  getValidationInspect: () => request<ValidationInspectResponse>('/api/validation/inspect'),

  runValidation: (seed = 42) =>
    request<ValidationReport>('/api/validation/run', {
      method: 'POST',
      body: JSON.stringify({ seed }),
    }),
};
