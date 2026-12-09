import { defineConfig } from 'vitest/config';

// Separate from vite.config.js on purpose: the renderer build is rooted at
// src/renderer, while unit tests live in tests/unit at the project root.
export default defineConfig({
  test: {
    root: '.',
    include: ['tests/**/*.test.js'],
    environment: 'node',
  },
});
