import React, { useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import './styles/tailwind.css';
import './styles/globals.css';
import { AppShell } from './components/layout/AppShell';
import { useStore } from './store';
import { applyThemeToDOM } from './styles/theme';
import type { ActiveView } from '@shared/types';

const VIEW_KEYS: Record<string, ActiveView> = {
  '1': 'home',
  '2': 'workflows',
  '3': 'skills',
  '4': 'prompts',
  '5': 'settings',
};

const App: React.FC = () => {
  const themeMode = useStore((s) => s.themeMode);

  useEffect(() => {
    applyThemeToDOM(themeMode);
  }, [themeMode]);

  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const isMeta = e.metaKey || e.ctrlKey;

      // Cmd+N: Quick Eval (open quick eval modal and switch to workflows view)
      if (isMeta && e.key === 'n') {
        e.preventDefault();
        useStore.getState().setShowQuickEvalModal(true);
        useStore.getState().setActiveView('workflows');
        return;
      }

      // Cmd+1-5: Switch views
      if (isMeta && VIEW_KEYS[e.key]) {
        e.preventDefault();
        useStore.getState().setActiveView(VIEW_KEYS[e.key]);
        return;
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  return <AppShell />;
};

const root = createRoot(document.getElementById('root')!);
root.render(<App />);
