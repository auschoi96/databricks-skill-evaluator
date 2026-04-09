import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    rollupOptions: {
      external: ['node-pty', 'better-sqlite3'],
    },
    watch: {
      exclude: ['**/node_modules/**', '**/out/**', '**/tmp/**'],
    },
  },
  server: {
    watch: {
      ignored: ['**/node_modules/**', '**/out/**', '**/tmp/**'],
    },
  },
});
