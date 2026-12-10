/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

// GitHub Pages project page lives at https://<user>.github.io/vagus/
export default defineConfig({
  base: '/vagus/',
  plugins: [preact()],
  worker: { format: 'es' },
  build: { target: 'safari16', sourcemap: false },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
