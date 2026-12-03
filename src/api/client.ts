import type {
  AuditEntry,
  CaseBundle,
  CompleteBackup,
  Config,
  EngineMeta,
  LogVerifyResult,
  ObservationInput,
  SelfTestResult,
  SimulationResult,
} from '../types/trustchain';

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const { headers: customHeaders, ...rest } = options || {};
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...(customHeaders as Record<string, string> | undefined),
  };

  const res = await fetch(url, {
    ...rest,
    headers,
  });

  const json = (await res.json()) as { ok?: boolean; data?: T; error?: string };
  if (!res.ok || !json.ok) {
    throw new Error(json.error || `Request failed (${res.status})`);
  }
  return json.data as T;
}

export const api = {
  getMeta: () => request<EngineMeta>('/api/meta'),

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
};
