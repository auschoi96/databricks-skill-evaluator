import React, { useMemo, useCallback, useState } from 'react';
import type { WorkflowStep, WorkflowStepStatus, WorkflowStepType } from '@shared/types';

interface WorkflowDAGViewProps {
  steps: WorkflowStep[];
  selectedStepId: string | null;
  onSelectStep: (step: WorkflowStep) => void;
}

const NODE_W = 140;
const NODE_H = 56;
const GAP_X = 24;
const GAP_Y = 60;
const PAD = 24;

function formatElapsed(ms: number): string {
  const s = Math.floor(ms / 1000);
  const m = Math.floor(s / 60);
  if (m > 0) return `${m}m ${s % 60}s`;
  return `${s}s`;
}

function stepTypeLabel(type: WorkflowStepType): string {
  switch (type) {
    case 'claude_prompt': return 'Prompt';
    case 'validation': return 'Validation';
    case 'judge': return 'Judge';
    case 'gate': return 'Gate';
    case 'aggregate': return 'Score';
    default: return type;
  }
}

function statusFill(status: WorkflowStepStatus): string {
  switch (status) {
    case 'pending': return 'var(--bg-l2)';
    case 'waiting': return 'var(--bg-l2)';
    case 'running': return 'var(--accent)';
    case 'completed': return 'color-mix(in srgb, var(--success) 20%, transparent)';
    case 'failed': return 'color-mix(in srgb, var(--error) 20%, transparent)';
    case 'skipped': return 'color-mix(in srgb, var(--text-muted) 10%, transparent)';
    default: return 'var(--bg-l2)';
  }
}

function statusStroke(status: WorkflowStepStatus): string {
  switch (status) {
    case 'running': return 'var(--accent)';
    case 'completed': return 'var(--success)';
    case 'failed': return 'var(--error)';
    case 'skipped': return 'var(--text-muted)';
    case 'waiting': return 'var(--border)';
    default: return 'var(--border)';
  }
}

function statusStrokeDasharray(status: WorkflowStepStatus): string | undefined {
  return status === 'waiting' ? '4 3' : undefined;
}

interface NodeLayout {
  step: WorkflowStep;
  col: number;
  row: number;
  x: number;
  y: number;
}

function buildLayout(steps: WorkflowStep[]): { nodes: NodeLayout[]; edges: Array<{ from: string; to: string }> } {
  // Build dependency map
  const depMap = new Map<string, string[]>();
  const stepById = new Map<string, WorkflowStep>();
  for (const step of steps) {
    stepById.set(step.stepDefId, step);
    try {
      const deps: string[] = JSON.parse(step.dependsOnJson || '[]');
      depMap.set(step.stepDefId, deps);
    } catch {
      depMap.set(step.stepDefId, []);
    }
  }

  // Compute topological depth (column)
  const colMap = new Map<string, number>();
  function getCol(id: string, visited: Set<string>): number {
    if (colMap.has(id)) return colMap.get(id)!;
    if (visited.has(id)) return 0; // cycle guard
    visited.add(id);
    const deps = depMap.get(id) ?? [];
    if (deps.length === 0) {
      colMap.set(id, 0);
      return 0;
    }
    const maxDepCol = Math.max(...deps.map((d) => getCol(d, visited)));
    const col = maxDepCol + 1;
    colMap.set(id, col);
    return col;
  }
  for (const step of steps) {
    getCol(step.stepDefId, new Set());
  }

  // Group steps by depth (row) for vertical layout
  const rows = new Map<number, WorkflowStep[]>();
  for (const step of steps) {
    const depth = colMap.get(step.stepDefId) ?? 0;
    if (!rows.has(depth)) rows.set(depth, []);
    rows.get(depth)!.push(step);
  }

  // Find max row width for centering
  const maxNodesInRow = Math.max(...[...rows.values()].map(r => r.length));
  const totalRowWidth = maxNodesInRow * NODE_W + (maxNodesInRow - 1) * GAP_X;

  // Position nodes vertically (top-to-bottom)
  const nodes: NodeLayout[] = [];
  for (const [depth, rowSteps] of rows) {
    const rowWidth = rowSteps.length * NODE_W + (rowSteps.length - 1) * GAP_X;
    const rowOffsetX = (totalRowWidth - rowWidth) / 2; // center the row

    rowSteps.forEach((step, idx) => {
      nodes.push({
        step,
        col: idx,    // horizontal position within the row
        row: depth,  // vertical depth
        x: PAD + rowOffsetX + idx * (NODE_W + GAP_X),
        y: PAD + depth * (NODE_H + GAP_Y),
      });
    });
  }

  // Build edges
  const edges: Array<{ from: string; to: string }> = [];
  for (const step of steps) {
    const deps = depMap.get(step.stepDefId) ?? [];
    for (const dep of deps) {
      if (stepById.has(dep)) {
        edges.push({ from: dep, to: step.stepDefId });
      }
    }
  }

  return { nodes, edges };
}

function truncateText(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen - 1) + '\u2026';
}

const WorkflowDAGView: React.FC<WorkflowDAGViewProps> = ({ steps, selectedStepId, onSelectStep }) => {
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const { nodes, edges } = useMemo(() => buildLayout(steps), [steps]);

  const nodeMap = useMemo(() => {
    const m = new Map<string, NodeLayout>();
    for (const n of nodes) m.set(n.step.stepDefId, n);
    return m;
  }, [nodes]);

  // Compute SVG size
  const svgWidth = useMemo(() => {
    if (nodes.length === 0) return 300;
    return Math.max(...nodes.map((n) => n.x + NODE_W)) + PAD;
  }, [nodes]);
  const svgHeight = useMemo(() => {
    if (nodes.length === 0) return 200;
    return Math.max(...nodes.map((n) => n.y + NODE_H)) + PAD;
  }, [nodes]);

  // Build set of completed step IDs for edge coloring
  const completedIds = useMemo(() => {
    const s = new Set<string>();
    for (const step of steps) {
      if (step.status === 'completed') s.add(step.stepDefId);
    }
    return s;
  }, [steps]);

  const handleClick = useCallback(
    (step: WorkflowStep) => {
      onSelectStep(step);
    },
    [onSelectStep],
  );

  if (steps.length === 0) {
    return (
      <div style={{ padding: 20, fontSize: 12, color: 'var(--text-muted)', textAlign: 'center' }}>
        No steps defined.
      </div>
    );
  }

  return (
    <div style={{ overflow: 'auto', flex: 1 }}>
      <svg
        width={svgWidth}
        height={svgHeight}
        viewBox={`0 0 ${svgWidth} ${svgHeight}`}
        style={{ display: 'block' }}
      >
        <style>{`
          @keyframes pulse { 0%,100% { opacity: 0.7 } 50% { opacity: 1 } }
          .dag-node-running { animation: pulse 1.5s ease-in-out infinite; }
        `}</style>

        {/* Arrow marker */}
        <defs>
          <marker
            id="dag-arrow"
            viewBox="0 0 10 6"
            refX="10"
            refY="3"
            markerWidth="8"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 0 L 10 3 L 0 6 z" fill="var(--border)" />
          </marker>
          <marker
            id="dag-arrow-done"
            viewBox="0 0 10 6"
            refX="10"
            refY="3"
            markerWidth="8"
            markerHeight="6"
            orient="auto-start-reverse"
          >
            <path d="M 0 0 L 10 3 L 0 6 z" fill="var(--success)" />
          </marker>
        </defs>

        {/* Edges */}
        {edges.map((edge) => {
          const from = nodeMap.get(edge.from);
          const to = nodeMap.get(edge.to);
          if (!from || !to) return null;

          const x1 = from.x + NODE_W / 2;  // center bottom of source
          const y1 = from.y + NODE_H;       // bottom edge
          const x2 = to.x + NODE_W / 2;    // center top of target
          const y2 = to.y;                   // top edge
          const cy = (y1 + y2) / 2;         // control point Y

          const bothDone = completedIds.has(edge.from) && completedIds.has(edge.to);
          const strokeColor = bothDone ? 'var(--success)' : 'var(--border)';
          const marker = bothDone ? 'url(#dag-arrow-done)' : 'url(#dag-arrow)';

          return (
            <path
              key={`${edge.from}-${edge.to}`}
              d={`M ${x1} ${y1} C ${x1} ${cy}, ${x2} ${cy}, ${x2} ${y2}`}
              fill="none"
              stroke={strokeColor}
              strokeWidth={1.5}
              markerEnd={marker}
            />
          );
        })}

        {/* Nodes */}
        {nodes.map((node) => {
          const { step, x, y } = node;
          const isSelected = step.id === selectedStepId;
          const isHovered = step.id === hoveredId;
          const fill = statusFill(step.status);
          const stroke = isSelected ? 'var(--accent)' : statusStroke(step.status);
          const strokeWidth = isSelected ? 2 : 1;
          const dashArray = statusStrokeDasharray(step.status);
          const className = step.status === 'running' ? 'dag-node-running' : undefined;

          return (
            <g
              key={step.id}
              className={className}
              style={{ cursor: 'pointer' }}
              onClick={() => handleClick(step)}
              onMouseEnter={() => setHoveredId(step.id)}
              onMouseLeave={() => setHoveredId(null)}
            >
              <rect
                x={x}
                y={y}
                width={NODE_W}
                height={NODE_H}
                rx={6}
                ry={6}
                fill={fill}
                stroke={stroke}
                strokeWidth={strokeWidth}
                strokeDasharray={dashArray}
              />
              {/* Step name */}
              <text
                x={x + 10}
                y={y + 22}
                fontSize={12}
                fontWeight={600}
                fill="var(--text-primary)"
                fontFamily="inherit"
              >
                {truncateText(step.name, 16)}
              </text>
              {/* Type label */}
              <text
                x={x + 10}
                y={y + 36}
                fontSize={10}
                fill="var(--text-muted)"
                fontFamily="inherit"
              >
                {stepTypeLabel(step.type)}
              </text>
              {/* Duration in bottom-right */}
              {step.durationMs !== null && (
                <text
                  x={x + NODE_W - 8}
                  y={y + NODE_H - 8}
                  fontSize={10}
                  fill="var(--text-muted)"
                  fontFamily='"Geist Mono", "SF Mono", monospace'
                  textAnchor="end"
                >
                  {formatElapsed(step.durationMs)}
                </text>
              )}
              {/* Score badge */}
              {step.score !== null && (
                <>
                  <circle
                    cx={x + NODE_W - 14}
                    cy={y + 14}
                    r={10}
                    fill={step.score >= 7 ? 'var(--success)' : step.score >= 4 ? 'var(--warning)' : 'var(--error)'}
                    opacity={0.85}
                  />
                  <text
                    x={x + NODE_W - 14}
                    y={y + 18}
                    fontSize={8}
                    fontWeight={700}
                    fill="var(--bg-l0)"
                    textAnchor="middle"
                    fontFamily='"Geist Mono", "SF Mono", monospace'
                  >
                    {step.score.toFixed(0)}
                  </text>
                </>
              )}
              {/* Hover tooltip */}
              {isHovered && step.name.length > 16 && (
                <g>
                  <rect
                    x={x}
                    y={y - 24}
                    width={step.name.length * 7 + 12}
                    height={20}
                    rx={3}
                    fill="var(--bg-l3)"
                    stroke="var(--border)"
                    strokeWidth={1}
                  />
                  <text
                    x={x + 6}
                    y={y - 10}
                    fontSize={11}
                    fill="var(--text-primary)"
                    fontFamily="inherit"
                  >
                    {step.name}
                  </text>
                </g>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
};

export default WorkflowDAGView;
