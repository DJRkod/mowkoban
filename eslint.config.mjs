import js from '@eslint/js';
import tseslint from 'typescript-eslint';
import prettier from 'eslint-config-prettier';

export default tseslint.config(
  // dist-bench is the admin bench's build output. The dist entry does not
  // cover it -- that pattern matches a directory named exactly "dist" -- so
  // without its own entry, lint reads the minified bench bundle as source and
  // fails on it.
  { ignores: ['.claude/**', '**/dist/**', '**/dist-bench/**', '**/cdk.out/**', '**/node_modules/**', '**/coverage/**', '**/playwright-report/**', '**/test-results/**'] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  prettier,
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
  // Mockup capture scripts: standalone Node CommonJS, run by hand from the
  // command their README documents. They belong to no package, so nothing else
  // in the repo tells lint they are Node -- without this, root `eslint .` reads
  // them as browser ESM and fails on `require`, `__dirname` and `process`.
  {
    files: ['mockups/**/*.cjs'],
    languageOptions: {
      sourceType: 'commonjs',
      globals: {
        require: 'readonly',
        module: 'writable',
        __dirname: 'readonly',
        console: 'readonly',
        process: 'readonly',
        // Also Node globals, and omitted from this hand-list until a capture
        // script needed them to poll a dev server it had just spawned. Listed
        // here rather than declared per-file: they are genuinely Node's, so a
        // local `/* global */` would imply they were something special.
        fetch: 'readonly',
        setTimeout: 'readonly',
      },
    },
    rules: { '@typescript-eslint/no-require-imports': 'off' },
  },
);
