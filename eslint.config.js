import js from '@eslint/js';
import globals from 'globals';
import reactHooks from 'eslint-plugin-react-hooks';
import reactRefresh from 'eslint-plugin-react-refresh';
import tseslint from 'typescript-eslint';

export default tseslint.config(
  {
    ignores: ['dist', 'node_modules', 'coverage', '_bmad', '_bmad-output', '.agents'],
  },
  {
    extends: [js.configs.recommended, ...tseslint.configs.recommended],
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      ecmaVersion: 2022,
      globals: globals.browser,
    },
    plugins: {
      'react-hooks': reactHooks,
      'react-refresh': reactRefresh,
    },
    rules: {
      ...reactHooks.configs.flat.recommended.rules,
      'react-refresh/only-export-components': ['warn', { allowConstantExport: true }],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['src/storage/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'dexie', message: 'Import Dexie only inside src/storage/ (AD-2).' },
            {
              name: 'dexie-react-hooks',
              message: 'Import Dexie hooks only inside src/storage/ (AD-2).',
            },
          ],
          patterns: [
            {
              group: ['dexie/*'],
              message: 'Import Dexie only inside src/storage/ (AD-2).',
            },
          ],
        },
      ],
    },
  },
  {
    files: ['src/**/*.{ts,tsx}'],
    ignores: ['**/*.test.{ts,tsx}', 'src/test/**'],
    rules: {
      'no-restricted-globals': [
        'error',
        {
          name: 'localStorage',
          message: 'Never use localStorage; persist learner data in IndexedDB via StorageAdapter (INV-1).',
        },
      ],
      'no-restricted-properties': [
        'error',
        {
          object: 'window',
          property: 'localStorage',
          message: 'Never use window.localStorage; persist learner data in IndexedDB via StorageAdapter (INV-1).',
        },
        {
          object: 'globalThis',
          property: 'localStorage',
          message: 'Never use globalThis.localStorage; persist learner data in IndexedDB via StorageAdapter (INV-1).',
        },
      ],
    },
  },
  {
    files: ['src/domain/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            { name: 'react', message: 'src/domain/ must stay framework-free (zero React).' },
            { name: 'react-dom', message: 'src/domain/ must stay framework-free (zero React DOM).' },
            { name: 'dexie', message: 'src/domain/ must not import Dexie (AD-2).' },
            {
              name: 'dexie-react-hooks',
              message: 'src/domain/ must not import Dexie hooks (AD-2).',
            },
          ],
          patterns: [
            {
              group: [
                'react/*',
                'react-dom/*',
                'dexie/*',
                '../storage',
                '../storage/*',
                '../lexicon',
                '../lexicon/*',
                '../shared',
                '../shared/*',
                '../features',
                '../features/*',
              ],
              message: 'src/domain/ must stay pure and must not depend on React, Dexie, or outer app layers.',
            },
          ],
        },
      ],
      'no-restricted-globals': [
        'error',
        { name: 'window', message: 'src/domain/ must not reference DOM global window.' },
        { name: 'document', message: 'src/domain/ must not reference DOM global document.' },
        { name: 'localStorage', message: 'Never use localStorage (INV-1).' },
        { name: 'sessionStorage', message: 'src/domain/ must not reference sessionStorage.' },
        { name: 'indexedDB', message: 'src/domain/ must not reference indexedDB directly.' },
      ],
    },
  },
);
