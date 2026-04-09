import type { StateCreator } from 'zustand';

/** Toast notification */
export interface Notification {
  id: string;
  type: 'success' | 'error' | 'warning' | 'info';
  title: string;
  message?: string;
  durationMs?: number;
  action?: { label: string; onClick: () => void };
}

export interface NotificationSlice {
  notifications: Notification[];
  addNotification: (notification: Omit<Notification, 'id'>) => void;
  dismissNotification: (id: string) => void;
}

export const createNotificationSlice = <Store extends NotificationSlice>(): StateCreator<Store, [], [], NotificationSlice> =>
  (set) => ({
    notifications: [],

    addNotification: (notification) =>
      set((state) => ({
        notifications: [
          ...state.notifications,
          { ...notification, id: crypto.randomUUID() },
        ],
      } as Partial<Store>)),

    dismissNotification: (id) =>
      set((state) => ({
        notifications: state.notifications.filter((n: Notification) => n.id !== id),
      } as Partial<Store>)),
  });
