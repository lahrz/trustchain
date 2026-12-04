import React, { useMemo, useRef, useState } from 'react';
import {
  Check,
  Code2,
  Copy,
  GitBranch,
  ListTree,
  RotateCcw,
  Search,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { api } from '../api/client';
import type {
  CaseAnalysis,
  GraphEdge,
  GraphNode,
  OutcomeReport,
  Trace,
} from '../types/trustchain';

interface EvidenceGraphViewProps {
  caseId: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  mermaid: string;
  trace: Trace;
  outcome?: OutcomeReport | null;
  analysis?: CaseAnalysis;
  source?: 'engine' | 'sim';
}

const NODE_COL: Record<GraphNode['type'], number> = {
  SOURCE: 0,
  OBSERVATION: 1,
  FEATURE: 2,
  MISSING: 2,
  POLICY: 2,
  DECISION: 3,
  OUTCOME: 4,
};

const NODE_STYLE: Record<
  GraphNode['type'],
  { stroke: string; text: string; badgeClass: string }
> = {
  SOURCE: {
    stroke: '#64748B',
    text: 'SOURCE',
    badgeClass: 'text-slate-700 dark:text-slate-300',
  },
  OBSERVATION: {
    stroke: '#0D9488',
    text: 'OBSERVATION',
    badgeClass: 'text-teal-700 dark:text-teal-400',
  },
  FEATURE: {
    stroke: '#0F766E',
    text: 'FEATURE',
    badgeClass: 'text-teal-800 dark:text-teal-300',
  },
  MISSING: {
    stroke: '#D97706',
    text: 'MISSING',
    badgeClass: 'text-amber-700 dark:text-amber-400',
  },
  POLICY: {
    stroke: '#DC2626',
    text: 'POLICY',
    badgeClass: 'text-red-700 dark:text-red-400',
  },
  DECISION: {
    stroke: '#16A34A',
    text: 'DECISION',
    badgeClass: 'text-emerald-700 dark:text-emerald-400',
  },
  OUTCOME: {
    stroke: '#2563EB',
    text: 'OUTCOME',
    badgeClass: 'text-blue-700 dark:text-blue-400',
  },
};

function edgeStroke(rel: string): string {
  switch (rel) {
    case 'SUPPORTS':
    case 'RESULTED_IN':
      return '#16A34A';
    case 'CONTRADICTS':
    case 'BLAMED_FOR':
    case 'CONSTRAINS':
      return '#DC2626';
    case 'CONFLICTS_WITH':
    case 'MISSING_FOR':
      return '#D97706';
    default:
      return '#64748B';
  }
}

export const EvidenceGraphView: React.FC<EvidenceGraphViewProps> = ({
  caseId,
  nodes,
  edges,
  mermaid,
  trace,
  outcome,
  analysis,
  source = 'engine',
}) => {
  const [viewMode, setViewMode] = useState<'graph' | 'list' | 'mermaid'>('graph');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [upstreamIds, setUpstreamIds] = useState<string[]>([]);
  const [loadingUpstream, setLoadingUpstream] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [typeFilter, setTypeFilter] = useState<'ALL' | GraphNode['type']>('ALL');
  const [nodeSearch, setNodeSearch] = useState('');
  const [copied, setCopied] = useState(false);
  const [upstreamError, setUpstreamError] = useState<string | null>(null);

  const dragRef = useRef<{ active: boolean; startX: number; startY: number; origX: number; origY: number; moved: boolean }>({
    active: false,
    startX: 0,
    startY: 0,
    origX: 0,
    origY: 0,
    moved: false,
  });

  const layout = useMemo(() => {
    const cols: Record<number, GraphNode[]> = { 0: [], 1: [], 2: [], 3: [], 4: [] };
    for (const n of nodes) {
      const col = NODE_COL[n.type] ?? 2;
      cols[col].push(n);
    }
    const typeOrder: Record<string, number> = { FEATURE: 0, POLICY: 1, MISSING: 2 };
    cols[2].sort((a, b) => (typeOrder[a.type] ?? 9) - (typeOrder[b.type] ?? 9));

    const maxRows = Math.max(1, ...Object.values(cols).map((c) => c.length));
    const nodeW = 204;
    const nodeH = 48;
    const colGap = 265;
    const rowGap = 66;
    const padX = 48;
    const padY = 48;
    const hasOutcome = cols[4].length > 0;
    const numCols = hasOutcome ? 5 : 4;
    const width = padX * 2 + (numCols - 1) * colGap + nodeW;
    const height = Math.max(380, padY * 2 + maxRows * rowGap);

    const pos: Record<string, { x: number; y: number; node: GraphNode }> = {};
    for (let c = 0; c < numCols; c++) {
      const list = cols[c];
      const totalH = list.length * rowGap;
      const startY = (height - totalH) / 2 + rowGap / 2 - nodeH / 2;
      list.forEach((n, idx) => {
        pos[n.id] = {
          x: padX + c * colGap,
          y: startY + idx * rowGap,
          node: n,
        };
      });
    }

    return { pos, width, height, nodeW, nodeH, numCols, colGap, padX };
  }, [nodes]);

  const handleSelectNode = async (nid: string) => {
    if (dragRef.current.moved) return;
    if (selectedId === nid) {
      setSelectedId(null);
      setUpstreamIds([]);
      setUpstreamError(null);
      return;
    }
    setSelectedId(nid);
    setLoadingUpstream(true);
    setUpstreamError(null);
    try {
      const res = await api.upstream(caseId, nid, source);
      setUpstreamIds(res.upstream);
    } catch (err) {
      setUpstreamIds([]);
      setUpstreamError(err instanceof Error ? err.message : 'Unable to resolve upstream provenance');
    } finally {
      setLoadingUpstream(false);
    }
  };

  const downstreamIds = useMemo(() => {
    if (!selectedId) return [];
    const seen = new Set<string>();
    const stack = [selectedId];
    while (stack.length > 0) {
      const cur = stack.pop()!;
      for (const e of edges) {
        if (e.from === cur && e.rel !== 'PROVIDED_BY' && e.rel !== 'CONFLICTS_WITH' && !seen.has(e.to)) {
          seen.add(e.to);
          stack.push(e.to);
        }
        if (e.to === cur && e.rel === 'PROVIDED_BY' && !seen.has(e.from)) {
          seen.add(e.from);
          stack.push(e.from);
        }
      }
    }
    seen.delete(selectedId);
    return Array.from(seen);
  }, [selectedId, edges]);

  const searchMatchingIds = useMemo(() => {
    const q = nodeSearch.trim().toLowerCase();
    if (!q && typeFilter === 'ALL') return null;
    const set = new Set<string>();
    for (const n of nodes) {
      const typeOk = typeFilter === 'ALL' || n.type === typeFilter;
      const txt = `${n.id} ${n.label || ''} ${n.type} ${n.feature || ''}`.toLowerCase();
      const textOk = !q || txt.includes(q);
      if (typeOk && textOk) set.add(n.id);
    }
    return set;
  }, [nodes, nodeSearch, typeFilter]);

  const activeSet = useMemo(() => {
    if (selectedId) {
      return new Set<string>([selectedId, ...upstreamIds, ...downstreamIds]);
    }
    return searchMatchingIds;
  }, [selectedId, upstreamIds, downstreamIds, searchMatchingIds]);

  const selectedNode = useMemo(() => nodes.find((n) => n.id === selectedId) || null, [nodes, selectedId]);

  const selectedNodeDetails = useMemo(() => {
    if (!selectedNode) return null;
    const incomingEdges = edges.filter((e) => e.to === selectedNode.id);
    const outgoingEdges = edges.filter((e) => e.from === selectedNode.id);

    if (selectedNode.type === 'SOURCE') {
      const srcName = selectedNode.id.replace(/^src:/, '');
      const provObs = analysis?.provenance_observations.filter((o) => o.source === srcName) || [];
      const firstProv = provObs[0];
      const blamed = outcome?.error_attribution?.blamed_sources.includes(srcName) ?? false;
      return {
        title: `Source: ${srcName}`,
        rows: [
          { label: 'Base Reliability', value: selectedNode.reliability !== undefined ? selectedNode.reliability.toFixed(4) : '—' },
          { label: 'Verification Tier', value: firstProv ? `${firstProv.verification_label} (${firstProv.verification_tier})` : '—' },
          { label: 'Observations Provided', value: String(provObs.length || trace.evidence.observations.filter((o) => o.source === srcName).length) },
          { label: 'Blamed in Outcome Attribution', value: blamed ? 'Yes (BLAMED_FOR)' : 'No' },
        ],
        note: firstProv?.verification_note || null,
      };
    }

    if (selectedNode.type === 'OBSERVATION') {
      const obsId = selectedNode.id.replace(/^obs:/, '');
      const prov = analysis?.provenance_observations.find((o) => o.obs_id === obsId);
      const obs = prov || trace.evidence.observations.find((o) => o.obs_id === obsId);
      const conflictEdge = edges.find(
        (e) => e.rel === 'CONFLICTS_WITH' && (e.from === selectedNode.id || e.to === selectedNode.id)
      );
      return {
        title: `Observation ${obsId}: ${obs?.feature ?? selectedNode.feature}`,
        rows: [
          { label: 'Reported Value', value: String(obs?.value ?? selectedNode.value) },
          { label: 'Source', value: obs?.source ?? '—' },
          { label: 'Verification Tier', value: prov ? prov.verification_label : '—' },
          { label: 'Observation Age', value: `${obs?.age_days ?? selectedNode.age_days ?? 0} days` },
          { label: 'Freshness Decay', value: obs ? `${(obs.freshness * 100).toFixed(1)}% (halflife ${trace.config_snapshot.halflife_days}d)` : '—' },
          { label: 'Base → Effective Reliability', value: obs ? `${obs.base_reliability.toFixed(3)} → ${obs.eff_reliability.toFixed(3)}` : '—' },
          { label: 'Aggregation Weight Share', value: prov?.aggregation_weight_share !== null && prov?.aggregation_weight_share !== undefined ? `${(prov.aggregation_weight_share * 100).toFixed(1)}%` : 'Boolean / N/A' },
          { label: 'Source Conflict', value: conflictEdge ? `CONFLICTS_WITH (severity ${conflictEdge.severity?.toFixed(2)})` : 'No conflict' },
        ],
        note: prov?.verification_note || null,
      };
    }

    if (selectedNode.type === 'FEATURE') {
      const featName = selectedNode.id.replace(/^feat:/, '');
      const resolved = trace.evidence.resolved_features[featName];
      const contrib = trace.evidence.contributions.find((c) => c.feature === featName);
      return {
        title: `Resolved Feature: ${featName}`,
        rows: [
          { label: 'Resolved Value', value: String(resolved?.value ?? selectedNode.value) },
          { label: 'Resolution Method', value: resolved?.method ?? selectedNode.method ?? '—' },
          { label: 'Combined Reliability', value: resolved ? resolved.reliability.toFixed(4) : '—' },
          { label: 'Conflict Severity', value: resolved ? resolved.conflict_severity.toFixed(2) : '0.00' },
          { label: 'Model Signal / Weight', value: contrib ? `signal=${contrib.signal >= 0 ? '+' : ''}${contrib.signal.toFixed(3)} · weight=${contrib.weight.toFixed(2)}` : 'Policy / Auxiliary feature' },
          { label: 'Decision Contribution', value: contrib ? `${contrib.contribution >= 0 ? '+' : ''}${contrib.contribution.toFixed(4)} log-odds (${contrib.effect})` : 'Feeds policy layer only' },
        ],
        note: resolved?.derived_from ? `Derived from: ${resolved.derived_from.join(' / ')}` : null,
      };
    }

    if (selectedNode.type === 'POLICY') {
      const pid = selectedNode.id.replace(/^policy:/, '');
      const pexp = analysis?.policy_explanations.find((p) => p.policy_id === pid);
      const peval = trace.policy.evaluations.find((p) => p.policy_id === pid);
      return {
        title: `Policy ${pid}: ${peval?.name ?? selectedNode.label}`,
        rows: [
          { label: 'Effect', value: peval?.effect ?? '—' },
          { label: 'Blocks Automated Denial', value: peval?.blocks_deny ? 'Yes' : 'No' },
          { label: 'Overrode Model', value: pexp?.overrode_model ? `Yes (${trace.decision.model_action} → ${trace.decision.action})` : 'No' },
          { label: 'Trigger Detail', value: peval?.detail ?? '—' },
        ],
        note: pexp?.explanation || null,
      };
    }

    if (selectedNode.type === 'MISSING') {
      const field = selectedNode.id.replace(/^missing:/, '');
      const m = trace.missing_information.find((item) => item.field === field);
      return {
        title: `Missing Information: ${field}`,
        rows: [
          { label: 'Required Field', value: m?.required ? 'Yes (triggers P-007 if critical)' : 'Optional model feature' },
          { label: 'Model Weight', value: m ? m.model_weight.toFixed(2) : '—' },
          { label: 'Expected Logit Swing', value: m ? `±${m.expected_logit_swing.toFixed(3)}` : '—' },
          { label: 'Variance Added to Interval', value: m ? m.variance_added.toFixed(4) : '—' },
        ],
        note: m?.note ? `Note: ${m.note}` : 'Missing evidence increases logit variance and widens the 80% uncertainty interval.',
      };
    }

    if (selectedNode.type === 'DECISION') {
      return {
        title: `Decision: ${trace.decision.action}`,
        rows: [
          { label: 'Decided By', value: trace.decision.decided_by },
          { label: 'Model Recommendation', value: `${trace.decision.model_action} (${trace.decision.reason})` },
          { label: 'p(good) & 80% Interval', value: `${trace.uncertainty.p_good.toFixed(4)} [${trace.uncertainty.p_good_interval_80[0].toFixed(3)}, ${trace.uncertainty.p_good_interval_80[1].toFixed(3)}]` },
          { label: 'Model Snapshot Version', value: `Model v${trace.model_version}` },
        ],
        note: `Connected to ${incomingEdges.length} evidence/policy inputs and ${outgoingEdges.length} downstream outcome edges.`,
      };
    }

    return {
      title: `Outcome: ${outcome?.actual_outcome ?? selectedNode.actual_outcome}`,
      rows: [
        { label: 'Classification', value: outcome?.classification ?? selectedNode.classification ?? '—' },
        { label: 'Brier Score', value: String(outcome?.brier ?? selectedNode.brier ?? '—') },
        { label: 'Primary Heuristic Cause', value: outcome?.error_attribution?.primary_cause ?? 'N/A' },
        { label: 'Blamed Sources', value: outcome?.error_attribution?.blamed_sources.join(', ') || 'None' },
      ],
      note: outcome?.error_attribution?.recommended_remediation || null,
    };
  }, [selectedNode, edges, analysis, outcome, trace]);

  const copyMermaid = async () => {
    try {
      await navigator.clipboard.writeText(mermaid);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const resetViewport = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
    setSelectedId(null);
    setUpstreamIds([]);
    setTypeFilter('ALL');
    setNodeSearch('');
  };

  const onMouseDownSvg = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    dragRef.current = {
      active: true,
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
      moved: false,
    };
  };

  const onMouseMoveSvg = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!dragRef.current.active) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
      dragRef.current.moved = true;
    }
    setPan({ x: dragRef.current.origX + dx, y: dragRef.current.origY + dy });
  };

  const onMouseUpSvg = () => {
    dragRef.current.active = false;
    setTimeout(() => {
      dragRef.current.moved = false;
    }, 30);
  };

  const colHeaders = ['SOURCE', 'OBSERVATION', 'FEATURE / POLICY / MISSING', 'DECISION', 'OUTCOME'];

  const listNodes = useMemo(() => {
    if (!searchMatchingIds) return nodes;
    return nodes.filter((n) => searchMatchingIds.has(n.id));
  }, [nodes, searchMatchingIds]);

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-xs sm:text-sm text-slate-600 dark:text-slate-300">
          {selectedId ? (
            <span>
              Selected <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">{selectedId}</span>
              {' · '}
              <span className="tabular-nums">
                {loadingUpstream
                  ? 'Computing upstream...'
                  : `${upstreamIds.length} upstream · ${downstreamIds.length} downstream`}
              </span>
            </span>
          ) : (
            <span>
              Click any node to highlight causal lineage, or drag canvas to pan and zoom.
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 min-w-0 max-w-full">
          {/* Search & Type Filter */}
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={nodeSearch}
              onChange={(e) => setNodeSearch(e.target.value)}
              placeholder="Search node..."
              aria-label="Search evidence graph nodes"
              className="w-36 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-8 pr-2.5 py-1.5 text-xs text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-teal-500"
            />
          </div>

          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value as 'ALL' | GraphNode['type'])}
            aria-label="Filter graph node type"
            className="rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-2.5 py-1.5 text-xs font-mono text-slate-800 dark:text-slate-200"
          >
            <option value="ALL">ALL ({nodes.length})</option>
            {(['SOURCE', 'OBSERVATION', 'FEATURE', 'POLICY', 'MISSING', 'DECISION', 'OUTCOME'] as const).map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={resetViewport}
            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700 px-2.5 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reset</span>
          </button>

          {viewMode === 'graph' && (
            <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900">
              <button
                type="button"
                onClick={() => setZoom((z) => Math.max(0.75, +(z - 0.15).toFixed(2)))}
                aria-label="Zoom out graph"
                className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-l-lg cursor-pointer"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <span className="px-2 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() => setZoom((z) => Math.min(1.8, +(z + 0.15).toFixed(2)))}
                aria-label="Zoom in graph"
                className="p-1.5 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-r-lg cursor-pointer"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800 max-w-full overflow-x-auto">
            <button
              type="button"
              onClick={() => setViewMode('graph')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === 'graph'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <GitBranch className="w-3.5 h-3.5" />
              <span>Interactive Graph</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === 'list'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <ListTree className="w-3.5 h-3.5" />
              <span>Lineage View</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('mermaid')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === 'mermaid'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>Mermaid</span>
            </button>
          </div>
        </div>
      </div>

      {/* Edge Legend */}
      {viewMode === 'graph' && (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[11px] font-mono text-slate-600 dark:text-slate-400">
          <span><span className="text-emerald-600 dark:text-emerald-400 font-bold">───▶</span> SUPPORTS / RESULTED_IN</span>
          <span><span className="text-red-600 dark:text-red-400 font-bold">- - ▶</span> CONTRADICTS / CONSTRAINS / BLAMED_FOR</span>
          <span><span className="text-amber-600 dark:text-amber-400 font-bold">◀ - - ▶</span> CONFLICTS_WITH</span>
          <span><span className="text-amber-600 dark:text-amber-400 font-bold">· · ▶</span> MISSING_FOR</span>
          <span><span className="text-slate-500 font-bold">───▶</span> PROVIDED_BY / RESOLVES_INTO</span>
        </div>
      )}

      {nodes.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-slate-900/60 p-8 text-center text-xs text-slate-500 dark:text-slate-400">
          No provenance graph nodes were recorded for case <span className="font-mono">{caseId}</span>. Switch to Raw Card &amp; JSON or evaluate a decision with observations to inspect evidence lineage.
        </div>
      ) : null}

      {viewMode === 'graph' && nodes.length > 0 && (
        <div
          onMouseDown={onMouseDownSvg}
          onMouseMove={onMouseMoveSvg}
          onMouseUp={onMouseUpSvg}
          onMouseLeave={onMouseUpSvg}
          className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 min-h-[380px] overflow-auto cursor-grab active:cursor-grabbing"
        >
          <div
            style={{
              width: `${Math.round(layout.width * zoom)}px`,
              minWidth: '100%',
              transform: `translate(${pan.x}px, ${pan.y}px)`,
            }}
          >
            <svg
              width={Math.round(layout.width * zoom)}
              height={Math.round(layout.height * zoom)}
              viewBox={`0 0 ${layout.width} ${layout.height}`}
              className="block min-h-[380px] select-none"
              role="img"
              aria-label="Evidence provenance graph"
            >
              <defs>
                <marker id="arrow-slate" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="#64748B" />
                </marker>
                <marker id="arrow-green" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="#16A34A" />
                </marker>
                <marker id="arrow-red" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="#DC2626" />
                </marker>
                <marker id="arrow-amber" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
                  <path d="M 0 1.5 L 8 5 L 0 8.5 z" fill="#D97706" />
                </marker>
              </defs>

              {Array.from({ length: layout.numCols }).map((_, c) => (
                <text
                  key={c}
                  x={layout.padX + c * layout.colGap + layout.nodeW / 2}
                  y={24}
                  textAnchor="middle"
                  className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono font-semibold"
                >
                  {colHeaders[c]}
                </text>
              ))}

              {edges.map((e, i) => {
                const p1 = layout.pos[e.from];
                const p2 = layout.pos[e.to];
                if (!p1 || !p2) return null;

                const isConflict = e.rel === 'CONFLICTS_WITH';
                const sameCol = Math.abs(p1.x - p2.x) < 10;

                const x1 = sameCol ? p1.x : p1.x + layout.nodeW;
                const y1 = p1.y + layout.nodeH / 2;
                const x2 = p2.x;
                const y2 = p2.y + layout.nodeH / 2;

                const pathD = sameCol
                  ? `M ${x1} ${y1} C ${x1 - 46} ${y1}, ${x2 - 46} ${y2}, ${x2} ${y2}`
                  : `M ${x1} ${y1} C ${x1 + 72} ${y1}, ${x2 - 72} ${y2}, ${x2} ${y2}`;

                const midX = sameCol ? x1 - 36 : (x1 + x2) / 2;
                const midY = (y1 + y2) / 2;

                const touchesSelected = selectedId ? (e.from === selectedId || e.to === selectedId) : false;
                const inLineage = !activeSet || (activeSet.has(e.from) && activeSet.has(e.to));
                const showLabel = isConflict || e.rel === 'CONSTRAINS' || e.rel === 'BLAMED_FOR' || touchesSelected;

                const dashed =
                  e.rel === 'CONTRADICTS' ||
                  isConflict ||
                  e.rel === 'MISSING_FOR' ||
                  e.rel === 'BLAMED_FOR';

                const stroke = edgeStroke(e.rel);
                const marker =
                  stroke === '#16A34A'
                    ? 'url(#arrow-green)'
                    : stroke === '#DC2626'
                      ? 'url(#arrow-red)'
                      : stroke === '#D97706'
                        ? 'url(#arrow-amber)'
                        : 'url(#arrow-slate)';

                const edgeText = isConflict
                  ? `CONFLICT ${e.severity !== undefined ? e.severity.toFixed(2) : ''}`
                  : e.weight !== undefined
                    ? `${e.rel} (${e.weight >= 0 ? '+' : ''}${e.weight.toFixed(2)})`
                    : e.rel;

                return (
                  <g key={`${e.from}-${e.to}-${e.rel}-${i}`} style={{ opacity: inLineage ? 1 : 0.14 }}>
                    <title>{`${e.from} --[${edgeText}]--> ${e.to}`}</title>
                    <path
                      d={pathD}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={isConflict ? 2.4 : touchesSelected ? 2.2 : 1.5}
                      strokeDasharray={isConflict ? '6 3' : dashed ? '4 4' : undefined}
                      markerEnd={marker}
                      markerStart={isConflict ? marker : undefined}
                    />
                    {showLabel && (
                      <text
                        x={midX}
                        y={midY - 5}
                        textAnchor="middle"
                        className="text-[9px] font-mono font-semibold fill-slate-700 dark:fill-slate-200 paint-order-stroke"
                        style={{ stroke: 'var(--graph-label-halo, transparent)', strokeWidth: 3 }}
                      >
                        {edgeText}
                      </text>
                    )}
                  </g>
                );
              })}

              {nodes.map((n) => {
                const box = layout.pos[n.id];
                if (!box) return null;
                const st = NODE_STYLE[n.type] || NODE_STYLE.FEATURE;
                const isSelected = selectedId === n.id;
                const isHighlighted = !activeSet || activeSet.has(n.id);
                const label = n.label || n.id;
                const truncated = label.length > 26 ? label.slice(0, 25) + '…' : label;
                const isMissing = n.type === 'MISSING';

                return (
                  <g
                    key={n.id}
                    onClick={() => handleSelectNode(n.id)}
                    className="cursor-pointer"
                    style={{ opacity: isHighlighted ? 1 : 0.2, transition: 'opacity 150ms ease' }}
                  >
                    <title>{`${n.type}: ${label} (${n.id})${n.eff_reliability !== undefined ? ` | eff_rel=${n.eff_reliability.toFixed(2)}` : ''}`}</title>
                    <rect
                      x={box.x}
                      y={box.y}
                      width={layout.nodeW}
                      height={layout.nodeH}
                      rx={8}
                      className="fill-white dark:fill-slate-900 transition-colors"
                      stroke={isSelected ? '#0D9488' : st.stroke}
                      strokeWidth={isSelected ? 2.6 : 1.35}
                      strokeDasharray={isMissing ? '5 3' : undefined}
                    />
                    <text
                      x={box.x + 10}
                      y={box.y + 17}
                      className="fill-slate-500 dark:fill-slate-400 text-[9px] font-mono font-semibold"
                    >
                      {st.text}
                    </text>
                    <text
                      x={box.x + 10}
                      y={box.y + 34}
                      className="fill-slate-900 dark:fill-slate-100 text-[11px] font-mono"
                    >
                      {truncated}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
        </div>
      )}

      {viewMode === 'list' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {listNodes.map((n) => {
              const st = NODE_STYLE[n.type] || NODE_STYLE.FEATURE;
              const isSelected = selectedId === n.id;
              const isHighlighted = !activeSet || activeSet.has(n.id);
              return (
                <button
                  key={n.id}
                  type="button"
                  onClick={() => handleSelectNode(n.id)}
                  className={`text-left rounded-lg border p-3 transition-all cursor-pointer ${
                    isSelected
                      ? 'border-teal-600 dark:border-teal-400 bg-teal-50/60 dark:bg-teal-950/30'
                      : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                  } ${isHighlighted ? 'opacity-100' : 'opacity-40'}`}
                >
                  <div className={`text-[10px] font-mono font-semibold ${st.badgeClass}`}>{st.text}</div>
                  <div className="text-xs font-mono font-medium text-slate-900 dark:text-slate-100 mt-0.5 truncate">
                    {n.label || n.id}
                  </div>
                  <div className="text-[10px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 truncate">{n.id}</div>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {viewMode === 'mermaid' && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100 p-4">
          <div className="flex items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-800">
            <span className="text-xs font-mono text-slate-400">
              to_mermaid() · {nodes.length} nodes · {edges.length} edges
            </span>
            <button
              type="button"
              onClick={copyMermaid}
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-800 hover:bg-slate-700 px-2.5 py-1 text-xs font-medium text-slate-200 cursor-pointer"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
              <span>{copied ? 'Copied' : 'Copy Mermaid'}</span>
            </button>
          </div>
          <pre className="text-xs font-mono leading-relaxed overflow-x-auto max-h-96">{mermaid}</pre>
        </div>
      )}

      {/* Rich Node Inspector */}
      {selectedNode && selectedNodeDetails && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-4 text-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-slate-200 dark:border-slate-800">
            <div>
              <span className="font-mono text-[11px] text-teal-700 dark:text-teal-400 font-semibold">
                {selectedNode.type}
              </span>
              <span className="mx-2 text-slate-400">·</span>
              <span className="font-semibold text-slate-900 dark:text-slate-100">{selectedNodeDetails.title}</span>
            </div>
            <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
              {selectedNode.id}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {selectedNodeDetails.rows.map((r) => (
              <div key={r.label}>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">{r.label}</div>
                <div className="font-mono font-medium text-slate-900 dark:text-slate-100 mt-0.5 break-words">
                  {r.value}
                </div>
              </div>
            ))}
          </div>

          {selectedNodeDetails.note && (
            <p className="text-xs text-slate-600 dark:text-slate-300 pt-2 border-t border-slate-200 dark:border-slate-800">
              {selectedNodeDetails.note}
            </p>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-200 dark:border-slate-800">
            <div>
              <div className="font-medium text-slate-700 dark:text-slate-300 mb-1">
                Upstream Provenance Lineage ({upstreamIds.length})
              </div>
              {upstreamError ? (
                <div className="flex items-center gap-2 text-red-600 dark:text-red-400">
                  <span>{upstreamError}</span>
                  <button
                    type="button"
                    onClick={() => {
                      const target = selectedId;
                      if (target) {
                        setSelectedId(null);
                        void handleSelectNode(target);
                      }
                    }}
                    className="underline font-medium cursor-pointer"
                  >
                    Retry
                  </button>
                </div>
              ) : upstreamIds.length === 0 ? (
                <div className="text-slate-500 dark:text-slate-400">Root node (no upstream dependencies).</div>
              ) : (
                <div className="flex flex-wrap gap-x-2.5 gap-y-1 font-mono text-[11px] text-teal-700 dark:text-teal-300">
                  {upstreamIds.map((u) => (
                    <button
                      key={u}
                      type="button"
                      onClick={() => handleSelectNode(u)}
                      className="hover:underline cursor-pointer"
                    >
                      {u}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div>
              <div className="font-medium text-slate-700 dark:text-slate-300 mb-1">
                Downstream Impact Path ({downstreamIds.length})
              </div>
              {downstreamIds.length === 0 ? (
                <div className="text-slate-500 dark:text-slate-400">Terminal node.</div>
              ) : (
                <div className="flex flex-wrap gap-x-2.5 gap-y-1 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                  {downstreamIds.map((dId) => (
                    <button
                      key={dId}
                      type="button"
                      onClick={() => handleSelectNode(dId)}
                      className="hover:underline cursor-pointer"
                    >
                      {dId}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
