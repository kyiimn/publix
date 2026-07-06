import tseslint from "typescript-eslint";

// Type-checked rules applied only to TypeScript source files.
// Each consuming package must add parserOptions with projectService
// in its own eslint.config.js (see packages/core/eslint.config.js for reference).
const tsFiles = tseslint.config({
  files: ["**/*.ts", "**/*.tsx"],
  extends: [...tseslint.configs.strictTypeChecked],
  rules: {
    "@typescript-eslint/no-explicit-any": "error",
    "@typescript-eslint/explicit-function-return-type": "warn",
  },
});

// Non-type-checked rules for JS config files (eslint.config.js, vite.config.js, etc.).
// strictTypeChecked must NOT apply here — those rules require type information.
const jsFiles = tseslint.config({
  files: ["**/*.{js,mjs,cjs}"],
  extends: [...tseslint.configs.strict],
  rules: {
    "@typescript-eslint/no-explicit-any": "error",
  },
});

export default [...tsFiles, ...jsFiles];