// ESLint flat config - JavaScript only (no TypeScript), no extra plugins.
// Globals are declared explicitly so no additional packages are required.

const browserGlobals = {
  window: 'readonly',
  document: 'readonly',
  navigator: 'readonly',
  console: 'readonly',
  setTimeout: 'readonly',
  clearTimeout: 'readonly',
  setInterval: 'readonly',
  clearInterval: 'readonly',
  fetch: 'readonly',
  URL: 'readonly',
  localStorage: 'readonly',
  CustomEvent: 'readonly',
  HTMLElement: 'readonly',
  ResizeObserver: 'readonly',
  requestAnimationFrame: 'readonly',
  cancelAnimationFrame: 'readonly',
};

const nodeGlobals = {
  console: 'readonly',
  process: 'readonly',
  __dirname: 'readonly',
  __filename: 'readonly',
  Buffer: 'readonly',
  setTimeout: 'readonly',
  clearTimeout: 'readonly',
  setInterval: 'readonly',
  clearInterval: 'readonly',
  URL: 'readonly',
  fetch: 'readonly',
};

const baseRules = {
  'no-unused-vars': ['error', { argsIgnorePattern: '^_', caughtErrorsIgnorePattern: '^_' }],
  'no-undef': 'error',
  'no-var': 'error',
  'prefer-const': 'error',
  eqeqeq: ['error', 'smart'],
  'no-console': 'off',
};

export default [
  {
    ignores: ['dist/**', 'node_modules/**', 'docs/**', '**/*.md'],
  },
  {
    files: ['**/*.{js,jsx,mjs}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    rules: baseRules,
  },
  {
    // Renderer runs in the browser (sandboxed), never with Node.js globals.
    files: ['src/renderer/**/*.{js,jsx}'],
    languageOptions: { globals: browserGlobals },
  },
  {
    // Shared modules may run in both renderer and main/core (cross-env globals only).
    files: ['src/shared/**/*.js'],
    languageOptions: { globals: { URL: 'readonly' } },
  },
  {
    files: [
      'src/main/**/*.js',
      'src/core/**/*.js',
      'scripts/**/*.js',
      'tests/**/*.js',
      'vite.config.js',
      'eslint.config.js',
    ],
    languageOptions: { globals: nodeGlobals },
  },
  {
    // Sandboxed preload scripts must be CommonJS.
    files: ['src/preload/**/*.cjs'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: nodeGlobals,
    },
  },
];
