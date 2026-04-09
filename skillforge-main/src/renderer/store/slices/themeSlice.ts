import type { StateCreator } from 'zustand';
import type { ThemeMode } from '../../styles/theme';
import { nextTheme } from '../../styles/theme';

export interface ThemeSlice {
  themeMode: ThemeMode;
  toggleTheme: () => void;
}

export const createThemeSlice = <Store extends ThemeSlice>(): StateCreator<Store, [], [], ThemeSlice> =>
  (set) => ({
    themeMode: 'dbx-dark' as ThemeMode,

    toggleTheme: () =>
      set((state) => {
        const newTheme = nextTheme(state.themeMode);
        return { themeMode: newTheme } as Partial<Store>;
      }),
  });
