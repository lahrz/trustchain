import type {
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
  endpoint?: string;

  constructor(message: string, status: number, code?: string, endpoint?: string) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.endpoint = endpoint;
  }
}

export function resolveApiUrl(url: string): string {
  if (/^https?:\/\//i.test(url)) {
    return url;
  }
  const envBase =
    ((import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE_URL || '').trim();
  if (!envBase) {
    return url;
  }
  const normalizedBase = envBase.replace(/\/+$/, '');
  const normalizedPath = url.startsWith('/') ? url : `/${url}`;
  return `${normalizedBase}${normalizedPath}`;
}

function summarizeNonJsonBody(rawText: string): string {
  const stripped = rawText
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!stripped) return '';
  return stripped.length > 180 ? `${stripped.slice(0, 177)}...` : stripped;
}

export interface RawHttpResponse {
  ok: boolean;
  status: number;
  statusText: string;
  contentType: string | null;
  rawText: string;
}

export function parseApiResponse<T>(endpoint: string, res: RawHttpResponse): T {
  const trimmed = res.rawText.trim();
  let parsed: { ok?: boolean; data?: T; error?: string; code?: string } | null = null;
  if (trimmed) {
    try {
      const candidate = JSON.parse(trimmed) as unknown;
      if (candidate && typeof candidate === 'object' && !Array.isArray(candidate)) {
        parsed = candidate as { ok?: boolean; data?: T; error?: string; code?: string };
      }
    } catch {
      parsed = null;
    }
  }

  if (!res.ok) {
    if (parsed && typeof parsed.error === 'string' && parsed.error.trim()) {
      throw new ApiError(parsed.error, res.status, parsed.code, endpoint);
    }
    const snippet = summarizeNonJsonBody(res.rawText);
    if (res.status === 503) {
      throw new ApiError(
        `HTTP 503 Service Unavailable at ${endpoint}: Express/Python backend is unavailable in this hosting environment (${snippet || 'Service Unavailable'}).`,
        res.status,
        'BACKEND_UNAVAILABLE',
        endpoint
      );
    }
    throw new ApiError(
      `HTTP ${res.status} ${res.statusText || 'Error'} at ${endpoint}${snippet ? `: ${snippet}` : '.'}`,
      res.status,
      'HTTP_ERROR',
      endpoint
    );
  }

  if (!parsed) {
    const snippet = summarizeNonJsonBody(res.rawText);
    throw new ApiError(
      `Expected JSON response from ${endpoint} (HTTP ${res.status}, content-type: ${res.contentType || 'unknown'}), received non-JSON body${snippet ? ` ("${snippet}")` : ''}. The backend API server may not be attached to this host.`,
      res.status,
      'NON_JSON_RESPONSE',
      endpoint
    );
  }

  if (!parsed.ok) {
    throw new ApiError(
      parsed.error || `API request rejected at ${endpoint} (${res.status})`,
      res.status,
      parsed.code,
      endpoint
    );
  }

  return parsed.data as T;
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const targetUrl = resolveApiUrl(url);
  const { headers: customHeaders, ...rest } = options || {};
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(customHeaders as Record<string, string> | undefined),
  };

  let res: Response;
  try {
    res = await fetch(targetUrl, {
      ...rest,
      headers,
    });
  } catch (err) {
    const reason = err instanceof Error ? err.message : 'Network connection failed';
    throw new ApiError(
      `Unable to reach TrustChain API endpoint ${url}: ${reason}.`,
      0,
      'NETWORK_ERROR',
      url
    );
  }

  const rawText = await res.text();
  return parseApiResponse<T>(url, {
    ok: res.ok,
    status: res.status,
    statusText: res.statusText,
    contentType: res.headers.get('content-type'),
    rawText,
  });
}

export const api = {
  getHealth: () => request<SystemHealth>('/api/health'),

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
