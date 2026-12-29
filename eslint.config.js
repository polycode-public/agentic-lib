import js from "@eslint/js";
import google from "eslint-config-google";
import eslintPluginPrettierRecommended from "eslint-plugin-prettier/recommended";
import globals from "globals";
import promise from "eslint-plugin-promise";
import security from "eslint-plugin-security";
import sonarjs from "eslint-plugin-sonarjs";
import importPlugin from "eslint-plugin-import";

const modifiedGoogleConfig = { ...google, rules: { ...google.rules } };
delete modifiedGoogleConfig.rules["valid-jsdoc"];
delete modifiedGoogleConfig.rules["require-jsdoc"];

// The files of the kit and of the parts keep the format of the repository that they come from. They get the rules that
// find errors (eslint's recommended set and the security set), and no rule about style.
const COPIED = ["kit/**", "parts/**"];

/** @type {import('eslint').Linter.FlatConfig[]} */
export default [
  // Seed payloads are delivered verbatim into consumer repos and linted there in
  // their own browser+node context (the seed library is browser-aware). Don't lint
  // them with agentic-lib's node-only config.
  { ignores: ["seeds/src-tests/**"] },
  js.configs.recommended,
  { languageOptions: { globals: { ...globals.node } } },
  {
    files: COPIED,
    languageOptions: { globals: { ...globals.browser } },
    rules: { "no-empty": "warn", "no-unused-vars": "warn", "no-useless-escape": "warn" },
  },
  { ...modifiedGoogleConfig, ignores: COPIED },
  { ...eslintPluginPrettierRecommended, ignores: COPIED },
  {
    ignores: COPIED,
    plugins: {
      promise,
      security,
      sonarjs,
      import: importPlugin,
    },
    languageOptions: {
      ecmaVersion: 2023,
      sourceType: "module",
      globals: {
        ...globals.node,
      },
    },
    rules: {
      "prettier/prettier": "error",
      ...promise.configs.recommended.rules,
      "promise/avoid-new": "warn",
      "promise/no-new-statics": "error",
      "promise/valid-params": "error",
      "promise/prefer-await-to-then": "warn",

      ...sonarjs.configs.recommended.rules,
      "sonarjs/no-nested-conditional": "warn",
      "sonarjs/pseudo-random": "warn",
      "sonarjs/sonar-no-fallthrough": "off",
      "sonarjs/os-command": "off",
      "sonarjs/no-os-command-from-path": "off",
      "sonarjs/todo-tag": "off",
      "sonarjs/no-commented-code": "off",

      // Enabled non-recommended rules (SonarJS)
      "sonarjs/no-inverted-boolean-check": "warn",
      "sonarjs/no-useless-catch": "warn",

      // Local customizations
      "no-unused-vars": ["error", { argsIgnorePattern: "^_" }],
      "no-extra-semi": 2,
      "object-curly-newline": ["error", { consistent: true }],
      "array-element-newline": ["error", "consistent", { multiline: true, minItems: 10 }],
      "import/newline-after-import": ["error", { count: 1 }],
      "camelcase": "off",
      "import/no-amd": "error",
      "import/no-commonjs": "error",
      "import/no-import-module-exports": "error",
      "import/no-cycle": "error",
      "import/no-dynamic-require": "error",
      "import/no-self-import": "off",
      "import/no-unresolved": "off",
      "import/no-useless-path-segments": "error",
      "import/no-duplicates": "error",
      "sonarjs/fixme-tag": "warn",
    },
  },
  {
    files: ["**/*.js", "**/*.mjs"],
    ignores: ["**/tests/**/*.js", "**/*.test.js", "**/*.test.mjs", "eslint.config.js"],
    plugins: { security },
    rules: {
      ...security.configs.recommended.rules,
      "security/detect-non-literal-regexp": "off",
    },
  },
  {
    files: ["bin/**/*.js", "scripts/**/*.js"],
    rules: {
      "security/detect-non-literal-fs-filename": "off",
      "security/detect-object-injection": "off",
      "security/detect-unsafe-regex": "off",
    },
  },
  {
    // The command writes files at the paths of the kit, so each path is computed.
    files: ["src/**/*.mjs"],
    rules: { "security/detect-non-literal-fs-filename": "off" },
  },
  {
    ignores: ["build/", "coverage/", "dist/", "exports/", "node_modules/", "_developers/", "eslint.config.js"],
  },
];
