import React, { Component, type ErrorInfo, type ReactNode } from 'react';
import { Sidebar } from './Sidebar';
import { useStore } from '../../store';
import { WorkflowPanel } from '../workflow';
import SkillsPanel from '../skills/SkillsPanel';
import PromptCatalogView from '../prompts/PromptCatalogView';
import HomeDashboard from '../home/HomeDashboard';
import SettingsPanel from '../settings/SettingsPanel';

const PlaceholderView: React.FC<{ title: string }> = ({ title }) => (
  <div style={{ padding: 32 }}>
    <h2 style={{ fontSize: 20, fontWeight: 600, color: 'var(--text-primary)', marginBottom: 8 }}>
      {title}
    </h2>
    <p style={{ color: 'var(--text-muted)', fontSize: 13 }}>
      Coming soon.
    </p>
  </div>
);

class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  componentDidCatch(error: Error, info: ErrorInfo) { console.error('[ErrorBoundary]', error, info); }
  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 32, color: 'var(--error)' }}>
          <h2 style={{ fontSize: 16, fontWeight: 600, marginBottom: 8 }}>Something went wrong</h2>
          <pre style={{ fontSize: 12, color: 'var(--text-secondary)', whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
            {this.state.error.message}
          </pre>
          <button
            onClick={() => this.setState({ error: null })}
            style={{ marginTop: 12, padding: '6px 16px', fontSize: 12, background: 'var(--accent)', color: '#fff', border: 'none', borderRadius: 4, cursor: 'pointer' }}
          >
            Try Again
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export const AppShell: React.FC = () => {
  const activeView = useStore((s) => s.activeView);

  const renderView = () => {
    switch (activeView) {
      case 'home': return <HomeDashboard />;
      case 'workflows': return <WorkflowPanel />;
      case 'skills': return <SkillsPanel />;
      case 'prompts': return <PromptCatalogView />;
      case 'terminal': return <PlaceholderView title="Terminal" />;
      case 'settings': return <SettingsPanel />;
      default: return <HomeDashboard />;
    }
  };

  return (
    <div style={{ display: 'flex', width: '100vw', height: '100vh' }}>
      <Sidebar />
      <div style={{ flex: 1, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
        {/* Drag region for window dragging — top bar */}
        <div
          className="tab-bar-drag"
          style={{
            height: 38,
            flexShrink: 0,
            background: 'var(--bg-l1)',
            borderBottom: '1px solid var(--border)',
          }}
        />
        <main
          style={{
            flex: 1,
            overflow: 'auto',
            background: 'var(--bg-l0)',
          }}
        >
          <ErrorBoundary>
            {renderView()}
          </ErrorBoundary>
        </main>
      </div>
    </div>
  );
};
