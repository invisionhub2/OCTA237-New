import babelParser from '@babel/eslint-parser';
import js from '@eslint/js';
import eslintConfigPrettier from 'eslint-config-prettier';
import reactHooks from 'eslint-plugin-react-hooks';

export default [
  {
    ignores: [
      'dist/**',
      'dev-dist/**',
      'dist-server/**',
      'node_modules/**',
      'coverage/**',
      'vite.config.ts',
    ],
  },
  js.configs.recommended,
  {
    files: ['src/**/*.{ts,tsx}'],
    languageOptions: {
      parser: babelParser,
      ecmaVersion: 2022,
      sourceType: 'module',
      parserOptions: {
        requireConfigFile: false,
        babelOptions: {
          presets: ['@babel/preset-typescript', ['@babel/preset-react', { runtime: 'automatic' }]],
        },
      },
    },
    plugins: {
      'react-hooks': reactHooks,
    },
    rules: {
      ...reactHooks.configs.recommended.rules,
      // Handled with full type awareness by TypeScript 7.0 (`tsc --noEmit`)
      'no-undef': 'off',
      'no-unused-vars': 'off',
      'no-redeclare': 'off',
      'no-console': ['warn', { allow: ['warn', 'error'] }],
      eqeqeq: ['error', 'always'],
      curly: ['error', 'all'],
      'no-var': 'error',
      'prefer-const': 'error',
    },
  },
  // Clean Architecture boundary enforcement: Domain must stay pure
  {
    files: ['src/domain/**/*.ts'],
    ignores: ['src/domain/**/__tests__/**/*.test.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['react', 'react-*', 'express', '@google/genai', 'lucide-react', 'motion'],
              message:
                'Domain layer must remain independent of UI, server, and external provider libraries.',
            },
            {
              group: ['**/application/**', '**/infrastructure/**', '**/presentation/**'],
              message: 'Domain layer cannot depend on outer architectural layers.',
            },
          ],
        },
      ],
    },
  },
  // Clean Architecture boundary enforcement: Application depends only on Domain
  {
    files: ['src/application/**/*.ts'],
    ignores: ['src/application/**/__tests__/**/*.test.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['react', 'react-*', 'lucide-react', 'motion'],
              message: 'Application layer must not depend on React or UI libraries.',
            },
            {
              group: ['**/infrastructure/**', '**/presentation/**'],
              message:
                'Application layer must depend on domain abstractions/ports, not concrete infrastructure or presentation.',
            },
          ],
        },
      ],
    },
  },
  eslintConfigPrettier,
];
