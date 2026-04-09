import { create } from 'zustand';
import type { ActiveView } from '@shared/types';
import { createThemeSlice, type ThemeSlice } from './slices/themeSlice';
import { createNotificationSlice, type NotificationSlice } from './slices/notificationSlice';
import { createWorkflowSlice, type WorkflowSlice } from './slices/workflowSlice';

export interface AppState extends ThemeSlice, NotificationSlice, WorkflowSlice {
  activeView: ActiveView;
  setActiveView: (view: ActiveView) => void;
}

export const useStore = create<AppState>()((...args) => ({
  ...createThemeSlice<AppState>()(...args),
  ...createNotificationSlice<AppState>()(...args),
  ...createWorkflowSlice<AppState>()(...args),

  activeView: 'home',
  setActiveView: (view) => args[0]({ activeView: view }),
}));
