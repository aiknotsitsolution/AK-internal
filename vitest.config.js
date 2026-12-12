import { defineConfig } from 'vitest/config';

// Separate from vite.config.js on purpose: the renderer build is rooted at
// src/renderer, while unit tests live in tests/unit at the project root.
export default defineConfig({
  test: {
    root: '.',
    include: ['tests/**/*.test.js'],
    environment: 'node',
    // Integration suites launch visible Chromium; avoid parallel worker overlap on 8 GB hosts.
    fileParallelism: false,
  },
});
