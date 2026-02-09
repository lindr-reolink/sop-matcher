module.exports = {
  root: true,
  parser: '@typescript-eslint/parser',
  parserOptions: {
    ecmaVersion: 'latest',
    sourceType: 'module',
  },
  plugins: ['@typescript-eslint', 'import', 'boundaries'],
  extends: ['eslint:recommended', 'plugin:@typescript-eslint/recommended', 'plugin:import/recommended', 'prettier'],
  settings: {
    'import/resolver': {
      node: true,
    },
    'boundaries/elements': [
      { type: 'interfaces', pattern: 'src/interfaces/**' },
      { type: 'application', pattern: 'src/application/**' },
      { type: 'infrastructure', pattern: 'src/infrastructure/**' },
      { type: 'domain', pattern: 'src/domain/**' },
      { type: 'shared', pattern: 'src/shared/**' },
      { type: 'legacy', pattern: 'src/chat/**' },
      { type: 'legacy', pattern: 'src/knowledge/**' },
      { type: 'legacy', pattern: 'src/workflow/**' },
      { type: 'legacy', pattern: 'src/llm/**' },
      { type: 'legacy', pattern: 'src/observability/**' },
    ],
  },
  rules: {
    '@typescript-eslint/no-explicit-any': 'off',
    'no-useless-escape': 'off',
    'import/no-unresolved': 'off',
    'boundaries/element-types': [
      'error',
      {
        default: 'disallow',
        rules: [
          { from: ['interfaces'], allow: ['application', 'domain', 'shared'] },
          { from: ['application'], allow: ['application', 'domain', 'shared'] },
          { from: ['infrastructure'], allow: ['application', 'domain', 'shared', 'infrastructure', 'legacy'] },
          { from: ['domain'], allow: ['domain', 'shared'] },
          { from: ['shared'], allow: ['shared'] },
          { from: ['legacy'], allow: ['legacy', 'shared'] },
        ],
      },
    ],
  },
  ignorePatterns: ['dist/**', 'node_modules/**', '.runtime/**'],
};
