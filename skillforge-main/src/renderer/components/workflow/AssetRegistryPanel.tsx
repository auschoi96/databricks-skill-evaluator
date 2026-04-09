import React from 'react';
import { Database, GitBranch, BarChart3, Box, Cpu, FileCode, Server, HardDrive, Layers, FolderOpen, Package, Zap, AppWindow, ExternalLink, FolderClosed, Workflow, LayoutDashboard, Container } from 'lucide-react';
import type { DetectedAsset, AssetType, AssetConfidence, AssetRunStatus } from '@shared/types';

function assetTypeIcon(type: AssetType) {
  const size = 12;
  const style = { flexShrink: 0 as const, color: 'var(--text-secondary)' };
  switch (type) {
    case 'table': case 'view': case 'streaming_table': case 'materialized_view':
      return <Database size={size} style={style} />;
    case 'pipeline': case 'pipeline_run':
      return <GitBranch size={size} style={style} />;
    case 'dashboard': case 'dashboard_published':
      return <BarChart3 size={size} style={style} />;
    case 'job': case 'job_run':
      return <Box size={size} style={style} />;
    case 'notebook':
      return <FileCode size={size} style={style} />;
    case 'serving_endpoint':
      return <Server size={size} style={style} />;
    case 'volume':
      return <HardDrive size={size} style={style} />;
    case 'schema':
      return <Layers size={size} style={style} />;
    case 'catalog':
      return <FolderOpen size={size} style={style} />;
    case 'function':
      return <Zap size={size} style={style} />;
    case 'bundle': case 'bundle_run':
      return <Package size={size} style={style} />;
    case 'app':
      return <AppWindow size={size} style={style} />;
    default:
      return <Cpu size={size} style={style} />;
  }
}

function groupIcon(group: string) {
  const size = 11;
  const style: React.CSSProperties = { flexShrink: 0, color: 'var(--text-muted)' };
  switch (group) {
    case 'Workspace Files': return <FolderClosed size={size} style={style} />;
    case 'Pipelines': return <Workflow size={size} style={style} />;
    case 'Jobs': return <Box size={size} style={style} />;
    case 'Dashboards': return <LayoutDashboard size={size} style={style} />;
    case 'Tables': return <Database size={size} style={style} />;
    case 'Unity Catalog': return <Layers size={size} style={style} />;
    case 'Serving': return <Server size={size} style={style} />;
    case 'Apps': return <AppWindow size={size} style={style} />;
    case 'Bundles': return <Container size={size} style={style} />;
    default: return <Cpu size={size} style={style} />;
  }
}

function getAssetGroup(type: AssetType): string {
  switch (type) {
    case 'notebook': case 'unknown': return 'Workspace Files';
    case 'pipeline': case 'pipeline_run': return 'Pipelines';
    case 'job': case 'job_run': return 'Jobs';
    case 'dashboard': case 'dashboard_published': return 'Dashboards';
    case 'table': case 'view': case 'streaming_table': case 'materialized_view': return 'Tables';
    case 'schema': case 'catalog': case 'volume': case 'function': return 'Unity Catalog';
    case 'serving_endpoint': return 'Serving';
    case 'app': return 'Apps';
    case 'bundle': case 'bundle_run': return 'Bundles';
    default: return 'Other';
  }
}

function runStatusColor(status: AssetRunStatus): string {
  switch (status) {
    case 'succeeded': return 'var(--success)';
    case 'failed': return 'var(--error)';
    case 'running': return 'var(--accent)';
    case 'pending': return 'var(--warning)';
    default: return 'var(--text-muted)';
  }
}

function confidenceIndicator(confidence: AssetConfidence) {
  const size = 7;
  const base: React.CSSProperties = {
    display: 'inline-block',
    width: size,
    height: size,
    borderRadius: '50%',
    border: '1.5px solid var(--accent)',
    flexShrink: 0,
  };
  switch (confidence) {
    case 'high':
      return <span style={{ ...base, background: 'var(--accent)' }} title="High confidence" />;
    case 'medium':
      return (
        <span style={{ ...base, background: 'linear-gradient(to top, var(--accent) 50%, transparent 50%)' }} title="Medium confidence" />
      );
    case 'low':
      return <span style={{ ...base, background: 'transparent' }} title="Low confidence" />;
  }
}

interface AssetRegistryPanelProps {
  assets: DetectedAsset[];
  onOpenFile?: (filePath: string) => void;
}

const isLocalFile = (asset: DetectedAsset): boolean => {
  const id = asset.assetId;
  return id.startsWith('/') || /\.\w{1,10}$/.test(id);
};

const GROUP_ORDER = [
  'Workspace Files', 'Pipelines', 'Jobs', 'Dashboards',
  'Tables', 'Unity Catalog', 'Bundles', 'Serving', 'Apps', 'Other',
];

const AssetRegistryPanel: React.FC<AssetRegistryPanelProps> = ({ assets, onOpenFile }) => {
  // Deduplicate assets by assetId — keep the one with highest confidence
  const deduped = React.useMemo(() => {
    const map = new Map<string, DetectedAsset>();
    for (const a of assets) {
      if (a.assetId === 'unknown' || (!a.assetName && a.assetId === 'unknown')) continue;
      const key = `${a.assetType}:${a.assetId}`;
      const existing = map.get(key);
      if (!existing || a.confidence === 'high' || (a.confidence === 'medium' && existing.confidence === 'low')) {
        map.set(key, a);
      }
    }
    return [...map.values()];
  }, [assets]);

  // Group assets by category
  const groups = React.useMemo(() => {
    const grouped: Record<string, DetectedAsset[]> = {};
    for (const asset of deduped) {
      const group = getAssetGroup(asset.assetType);
      if (!grouped[group]) grouped[group] = [];
      grouped[group].push(asset);
    }
    // Sort groups in defined order
    const sorted: Array<[string, DetectedAsset[]]> = [];
    for (const name of GROUP_ORDER) {
      if (grouped[name]) sorted.push([name, grouped[name]]);
    }
    return sorted;
  }, [deduped]);

  if (deduped.length === 0) return null;

  return (
    <div style={styles.container}>
      {groups.map(([groupName, groupAssets]) => (
        <div key={groupName}>
          {/* Group header */}
          <div style={styles.groupHeader}>
            {groupIcon(groupName)}
            <span>{groupName}</span>
            <span style={styles.groupCount}>({groupAssets.length})</span>
          </div>
          {/* Asset rows */}
          {groupAssets.map((asset) => (
            <div
              key={asset.id}
              style={styles.assetRow}
              onMouseEnter={(e) => { e.currentTarget.style.background = 'var(--bg-l2)'; }}
              onMouseLeave={(e) => { e.currentTarget.style.background = 'transparent'; }}
            >
              {assetTypeIcon(asset.assetType)}
              {/* Name */}
              <span style={styles.assetName}>
                {isLocalFile(asset) && onOpenFile ? (
                  <span
                    onClick={() => onOpenFile(asset.assetId)}
                    style={{ color: 'var(--accent)', cursor: 'pointer' }}
                    title={`View: ${asset.assetId}`}
                  >
                    {asset.assetName || asset.assetId}
                  </span>
                ) : (
                  <span style={{ color: 'var(--text-primary)' }}>
                    {asset.assetName || asset.assetId}
                  </span>
                )}
              </span>
              {/* Type badge */}
              <span style={styles.typeBadge}>{asset.assetType}</span>
              {/* Status dot + label */}
              <span style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 3,
                fontSize: 10,
                fontWeight: 500,
                color: runStatusColor(asset.runStatus),
                flexShrink: 0,
              }}>
                <span style={{
                  width: 5,
                  height: 5,
                  borderRadius: '50%',
                  background: runStatusColor(asset.runStatus),
                  ...(asset.runStatus === 'running' ? { animation: 'bg-mini-pulse 1.5s ease-in-out infinite' } : {}),
                }} />
                {asset.runStatus}
              </span>
              {/* Confidence */}
              {confidenceIndicator(asset.confidence)}
              {/* Open in Databricks */}
              {asset.assetUrl && (
                <a
                  href={asset.assetUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={styles.openLink}
                  onClick={(e) => e.stopPropagation()}
                >
                  <ExternalLink size={9} />
                  Open in Databricks
                </a>
              )}
            </div>
          ))}
        </div>
      ))}
    </div>
  );
};

const styles: Record<string, React.CSSProperties> = {
  container: {
    border: '1px solid var(--border)',
    borderRadius: 4,
    overflow: 'auto',
    maxHeight: 280,
    marginTop: 6,
  },
  groupHeader: {
    display: 'flex',
    alignItems: 'center',
    gap: 5,
    padding: '5px 10px',
    fontSize: 10,
    fontWeight: 600,
    color: 'var(--text-muted)',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.3px',
    background: 'var(--bg-l1)',
    borderBottom: '1px solid var(--border)',
    position: 'sticky' as const,
    top: 0,
    zIndex: 1,
  },
  groupCount: {
    fontWeight: 400,
    color: 'var(--text-muted)',
  },
  assetRow: {
    display: 'flex',
    alignItems: 'center',
    gap: 8,
    padding: '4px 10px 4px 20px',
    height: 24,
    borderBottom: '1px solid var(--border)',
    transition: 'background 100ms ease-out',
  },
  assetName: {
    fontSize: 11,
    fontWeight: 500,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap' as const,
    flex: 1,
    minWidth: 0,
  },
  typeBadge: {
    fontSize: 9,
    fontWeight: 500,
    color: 'var(--text-muted)',
    textTransform: 'uppercase' as const,
    letterSpacing: '0.2px',
    padding: '1px 4px',
    background: 'var(--bg-l2)',
    borderRadius: 2,
    flexShrink: 0,
  },
  openLink: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: 3,
    fontSize: 10,
    fontWeight: 500,
    color: 'var(--accent)',
    textDecoration: 'none',
    padding: '1px 6px',
    background: 'color-mix(in srgb, var(--accent) 10%, transparent)',
    borderRadius: 3,
    border: '1px solid color-mix(in srgb, var(--accent) 20%, transparent)',
    flexShrink: 0,
    whiteSpace: 'nowrap' as const,
  },
};

export default AssetRegistryPanel;
