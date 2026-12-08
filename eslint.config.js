


import js from '@eslint/js';
import globals from 'globals';

export default [
  { ignores: ['node_modules/', 'public/', 'assets/', '.cache/'] },
  js.configs.recommended,
  {
    files: ['web/src/**/*.js', 'shared/**/*.js'],
    languageOptions: { ecmaVersion: 2023, sourceType: 'script', globals: { ...globals.browser, PIXI: 'readonly' } },
    rules: {
      'no-undef': 'off',
      'no-unused-vars': 'off',
      'no-empty': ['error', { allowEmptyCatch: true }],
      'no-redeclare': 'off',
    },
  },
  
  
  
  
  
  {
    files: ['shared/sim.js'],
    rules: {
      'no-restricted-properties': ['error', ...['hypot', 'sin', 'cos', 'tan', 'asin', 'acos', 'atan', 'atan2', 'sinh', 'cosh', 'tanh', 'asinh', 'acosh', 'atanh',
        'pow', 'exp', 'expm1', 'log', 'log2', 'log10', 'log1p', 'cbrt', 'random'].map((property) => ({ object: 'Math', property, message: 'not bit-identical across engines (or not seeded): the sim must replay the same everywhere' }))],
      'no-restricted-syntax': ['error', { selector: "BinaryExpression[operator='**'], AssignmentExpression[operator='**=']", message: '** is Math.pow: not bit-identical across engines' }],
    },
  },
  
  {
    files: ['tools/simcheck/*.js'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.browser, ...globals.node } },
  },
  {
    files: ['server/**/*.mjs', 'tools/**/*.mjs', 'test/**/*.mjs', 'eslint.config.js'],
    languageOptions: { ecmaVersion: 2024, sourceType: 'module', globals: { ...globals.node } },
    rules: {
      'no-unused-vars': ['warn', { args: 'none', caughtErrors: 'none' }],
      'no-empty': ['error', { allowEmptyCatch: true }],
    },
  },
];
