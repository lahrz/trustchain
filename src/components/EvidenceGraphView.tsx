import React, { useMemo, useState } from 'react';
import { Copy, Check, GitBranch, Code2, RotateCcw } from 'lucide-react';
import { motion } from 'motion/react';
import { api } from '../api/client';
import type { GraphEdge, GraphNode } from '../types/trustchain';

interface EvidenceGraphViewProps {
  caseId: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  mermaid: string;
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
  { lightBg: string; darkBg: string; stroke: string; text: string }
> = {
  SOURCE: {
    lightBg: '#F1F5F9',
    darkBg: '#1E293B',
    stroke: '#64748B',
    text: 'SOURCE',
  },
  OBSERVATION: {
    lightBg: '#FFFFFF',
    darkBg: '#0F172A',
    stroke: '#0D9488',
    text: 'OBSERVATION',
  },
  FEATURE: {
    lightBg: '#F0FDFA',
    darkBg: '#134E4A',
    stroke: '#0F766E',
    text: 'FEATURE',
  },
  MISSING: {
    lightBg: '#FFFBEB',
    darkBg: '#451A03',
    stroke: '#D97706',
    text: 'MISSING',
  },
  POLICY: {
    lightBg: '#FEF2F2',
    darkBg: '#450A0A',
    stroke: '#DC2626',
    text: 'POLICY',
  },
  DECISION: {
    lightBg: '#ECFDF5',
    darkBg: '#064E3B',
    stroke: '#16A34A',
    text: 'DECISION',
  },
  OUTCOME: {
    lightBg: '#EFF6FF',
    darkBg: '#172554',
    stroke: '#2563EB',
    text: 'OUTCOME',
  },
};

function edgeStroke(rel: string): string {
  switch (rel) {
    case 'SUPPORTS':
    case 'RESULTED_IN':
      return '#16A34A';
    case 'CONTRADICTS':
    case 'CONFLICTS_WITH':
    case 'BLAMED_FOR':
    case 'CONSTRAINS':
      return '#DC2626';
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
  source = 'engine',
}) => {
  const [viewMode, setViewMode] = useState<'graph' | 'mermaid'>('graph');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [upstreamIds, setUpstreamIds] = useState<string[]>([]);
  const [loadingUpstream, setLoadingUpstream] = useState(false);
  const [copied, setCopied] = useState(false);

  const layout = useMemo(() => {
    const cols: Record<number, GraphNode[]> = { 0: [], 1: [], 2: [], 3: [], 4: [] };
    for (const n of nodes) {
      const col = NODE_COL[n.type] ?? 2;
      cols[col].push(n);
    }
    const typeOrder: Record<string, number> = { FEATURE: 0, POLICY: 1, MISSING: 2 };
    cols[2].sort((a, b) => (typeOrder[a.type] ?? 9) - (typeOrder[b.type] ?? 9));

    const maxRows = Math.max(1, ...Object.values(cols).map((c) => c.length));
    const nodeW = 190;
    const nodeH = 44;
    const colGap = 250;
    const rowGap = 62;
    const padX = 28;
    const padY = 44;
    const hasOutcome = cols[4].length > 0;
    const numCols = hasOutcome ? 5 : 4;
    const width = padX * 2 + (numCols - 1) * colGap + nodeW;
    const height = Math.max(360, padY * 2 + maxRows * rowGap);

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
    if (selectedId === nid) {
      setSelectedId(null);
      setUpstreamIds([]);
      return;
    }
    setSelectedId(nid);
    setLoadingUpstream(true);
    try {
      const res = await api.upstream(caseId, nid, source);
      setUpstreamIds(res.upstream);
    } catch {
      setUpstreamIds([]);
    } finally {
      setLoadingUpstream(false);
    }
  };

  const activeSet = useMemo(() => {
    if (!selectedId) return null;
    return new Set<string>([selectedId, ...upstreamIds]);
  }, [selectedId, upstreamIds]);

  const selectedNode = useMemo(() => nodes.find((n) => n.id === selectedId) || null, [nodes, selectedId]);

  const copyMermaid = async () => {
    try {
      await navigator.clipboard.writeText(mermaid);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore
    }
  };

  const colHeaders = ['SOURCE', 'OBSERVATION', 'FEATURE / POLICY / MISSING', 'DECISION', 'OUTCOME'];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="text-sm text-slate-600 dark:text-slate-300">
          {selectedId ? (
            <span>
              Provenance lineage for <span className="font-mono font-medium text-slate-900 dark:text-slate-100">{selectedId}</span>
              {' · '}
              <span className="tabular-nums">{loadingUpstream ? 'Computing upstream...' : `${upstreamIds.length} upstream nodes`}</span>
            </span>
          ) : (
            <span>Click any node to highlight its directional provenance lineage via <span className="font-mono">graph.upstream()</span>.</span>
          )}
        </div>

        <div className="flex items-center gap-2">
          {selectedId && (
            <button
              type="button"
              onClick={() => {
                setSelectedId(null);
                setUpstreamIds([]);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Clear Selection</span>
            </button>
          )}
          <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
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
              onClick={() => setViewMode('mermaid')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                viewMode === 'mermaid'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>Mermaid (graph LR)</span>
            </button>
          </div>
        </div>
      </div>

      {viewMode === 'graph' ? (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 overflow-x-auto">
          <svg
            viewBox={`0 0 ${layout.width} ${layout.height}`}
            className="w-full min-w-[780px] h-auto select-none"
            role="img"
            aria-label="Evidence provenance graph"
          >
            {/* Column headers */}
            {Array.from({ length: layout.numCols }).map((_, c) => (
              <text
                key={c}
                x={layout.padX + c * layout.colGap + layout.nodeW / 2}
                y={24}
                textAnchor="middle"
                className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono font-medium"
              >
                {colHeaders[c]}
              </text>
            ))}

            {/* Edges */}
            {edges.map((e, i) => {
              const p1 = layout.pos[e.from];
              const p2 = layout.pos[e.to];
              if (!p1 || !p2) return null;
              const x1 = p1.x + layout.nodeW;
              const y1 = p1.y + layout.nodeH / 2;
              const x2 = p2.x;
              const y2 = p2.y + layout.nodeH / 2;

              // Same-column conflict edge curves to the left
              const sameCol = Math.abs(p1.x - p2.x) < 10;
              const pathD = sameCol
                ? `M ${p1.x} ${y1} C ${p1.x - 42} ${y1}, ${p2.x - 42} ${y2}, ${p2.x} ${y2}`
                : `M ${x1} ${y1} C ${x1 + 65} ${y1}, ${x2 - 65} ${y2}, ${x2} ${y2}`;

              const isHighlighted = !activeSet || (activeSet.has(e.from) && activeSet.has(e.to));
              const dashed = e.rel === 'CONTRADICTS' || e.rel === 'CONFLICTS_WITH' || e.rel === 'MISSING_FOR' || e.rel === 'BLAMED_FOR';

              return (
                <g key={`${e.from}-${e.to}-${e.rel}-${i}`} style={{ opacity: isHighlighted ? 1 : 0.14 }}>
                  <path
                    d={pathD}
                    fill="none"
                    stroke={edgeStroke(e.rel)}
                    strokeWidth={isHighlighted && activeSet ? 2.2 : 1.5}
                    strokeDasharray={dashed ? '5 4' : undefined}
                  />
                </g>
              );
            })}

            {/* Nodes */}
            {nodes.map((n) => {
              const box = layout.pos[n.id];
              if (!box) return null;
              const st = NODE_STYLE[n.type] || NODE_STYLE.FEATURE;
              const isSelected = selectedId === n.id;
              const isHighlighted = !activeSet || activeSet.has(n.id);
              const label = n.label || n.id;
              const truncated = label.length > 26 ? label.slice(0, 25) + '…' : label;

              return (
                <motion.g
                  key={n.id}
                  onClick={() => handleSelectNode(n.id)}
                  className="cursor-pointer"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: isHighlighted ? 1 : 0.22 }}
                  transition={{ duration: 0.18 }}
                >
                  <rect
                    x={box.x}
                    y={box.y}
                    width={layout.nodeW}
                    height={layout.nodeH}
                    rx={8}
                    className="fill-white dark:fill-slate-900 transition-colors"
                    stroke={isSelected ? '#0D9488' : st.stroke}
                    strokeWidth={isSelected ? 2.5 : 1.25}
                  />
                  <text
                    x={box.x + 10}
                    y={box.y + 16}
                    className="fill-slate-400 dark:fill-slate-400 text-[9px] font-mono font-semibold"
                  >
                    {st.text}
                  </text>
                  <text
                    x={box.x + 10}
                    y={box.y + 32}
                    className="fill-slate-900 dark:fill-slate-100 text-[11px] font-mono"
                  >
                    {truncated}
                  </text>
                </motion.g>
              );
            })}
          </svg>
        </div>
      ) : (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-950 text-slate-100 p-4">
          <div className="flex items-center justify-between gap-2 pb-3 mb-3 border-b border-slate-800">
            <span className="text-xs font-mono text-slate-400">to_mermaid() · {nodes.length} nodes · {edges.length} edges</span>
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

      {selectedNode && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 p-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 pb-2 mb-2 border-b border-slate-200 dark:border-slate-800">
            <div className="font-mono font-semibold text-slate-900 dark:text-slate-100">
              {selectedNode.type} · {selectedNode.id}
            </div>
            <div className="text-slate-500 dark:text-slate-400 tabular-nums">
              Upstream lineage count: {upstreamIds.length}
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <div className="font-medium text-slate-700 dark:text-slate-300 mb-1">Node Attributes</div>
              <pre className="font-mono text-[11px] text-slate-600 dark:text-slate-300 overflow-x-auto">
                {JSON.stringify(selectedNode, null, 2)}
              </pre>
            </div>
            <div>
              <div className="font-medium text-slate-700 dark:text-slate-300 mb-1">Upstream Provenance Nodes</div>
              {upstreamIds.length === 0 ? (
                <div className="text-slate-500 dark:text-slate-400">Root node (no upstream nodes).</div>
              ) : (
                <div className="flex flex-wrap gap-x-2 gap-y-1 font-mono text-[11px] text-teal-700 dark:text-teal-300">
                  {upstreamIds.map((u) => (
                    <span key={u}>{u}</span>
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
