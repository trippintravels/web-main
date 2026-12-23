/// <reference types="vitest/config" />
import { fileURLToPath } from 'node:url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

const src = fileURLToPath(new URL('./src', import.meta.url));

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  return {
    plugins: [react()],
    resolve: { alias: { '@': src } },
    server: {
      port: 5174,
      proxy: { '/admin': { target: env.VITE_API_BASE, changeOrigin: true } },
    },
    test: {
      environment: 'node',
      include: ['src/**/*.{test,spec}.{js,jsx}'],
      globals: true,
    },
  };
});
