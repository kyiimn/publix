import nodeConfig from "../core/eslint/node.js";

export default [
  ...nodeConfig,
  {
    files: ["**/*.ts"],
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    ignores: ["dist/", "eslint.config.js", "vitest.config.ts"],
  },
];