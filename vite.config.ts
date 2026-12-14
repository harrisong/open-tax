import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { browserPlugin } from './build/browser-plugin';

export default defineConfig(({ mode }) => {
  const browser = mode === 'browser';
  const base = browser ? '/open-tax/' : '/';
  return {
    base,
    plugins: [react(), ...(browser ? [browserPlugin(base)] : [])],
    build: { outDir: browser ? 'dist-web' : 'dist', modulePreload: false },
    server: { port: 5173, proxy: browser ? undefined : { '/api': 'http://127.0.0.1:4310' } },
  };
});
