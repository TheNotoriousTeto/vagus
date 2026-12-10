/// <reference types="vitest/config" />
import { defineConfig } from 'vite';

// GitHub Pages project page lives at https://<user>.github.io/vagus/
export default defineConfig({
  base: '/vagus/',
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts'],
  },
});
