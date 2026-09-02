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
);
