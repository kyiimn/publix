import nodeConfig from "./eslint/node.js";

export default [
  ...nodeConfig,
  {
    // parserOptions must be set per-package so projectService resolves
    // the correct tsconfig.json relative to THIS package root.
    files: ["**/*.ts"],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    // Exclude root-level TS config files from projectService parsing.
    // These files are outside tsconfig.json's `include` and will cause
    // "parserOptions.project" errors if linted with type-checked rules.
    ignores: ["dist/", "eslint.config.js", "vitest.config.ts", "vite.config.ts"],
  },
];