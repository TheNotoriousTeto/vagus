/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

// GitHub Pages project page lives at https://<user>.github.io/<repo>/.
// The repo is expected to be named "vagus"; set VAGUS_BASE to override.
export default defineConfig({
  base: process.env.VAGUS_BASE ?? '/vagus/',
  plugins: [preact()],
  worker: { format: 'es' },
  build: { target: 'safari16', sourcemap: false },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
