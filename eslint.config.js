import js from "@eslint/js";
import boundaries from "eslint-plugin-boundaries";
import importX from "eslint-plugin-import-x";
import reactHooks from "eslint-plugin-react-hooks";
import tseslint from "typescript-eslint";

const engineRestrictedPaths = [
  { name: "react", message: "src/engine must remain React-free." },
  { name: "react-dom", message: "src/engine must remain React-free." },
  { name: "zustand", message: "src/engine must not import Zustand." },
  { name: "@tauri-apps/api", message: "src/engine must not import @tauri-apps/api directly." },
];

const engineRestrictedPatterns = [
  {
    group: ["@tauri-apps/api/*"],
    message: "src/engine must not import @tauri-apps/api directly.",
  },
  {
    group: ["@/shared/api/*", "../../shared/api/*", "../../../shared/api/*"],
    message: "src/engine must depend on capability ports rather than src/shared/api adapters.",
  },
];

export default [
  {
    linterOptions: {
      reportUnusedDisableDirectives: false,
    },
  },
  {
    ignores: [
      "dist/**",
      "packages/*/dist/**",
      "node_modules/**",
      "src-tauri/**",
      "docs/**",
      "public/**",
      "coverage/**",
      "playwright-report/**",
      "test-results/**",
    ],
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    languageOptions: {
      parser: tseslint.parser,
      parserOptions: {
        ecmaVersion: "latest",
        sourceType: "module",
        ecmaFeatures: {
          jsx: true,
        },
      },
    },
    plugins: {
      "@typescript-eslint": tseslint.plugin,
      boundaries,
      "import-x": importX,
      "react-hooks": reactHooks,
    },
    settings: {
      "import-x/resolver": {
        typescript: {
          project: "./tsconfig.json",
        },
      },
      "boundaries/elements": [
        { type: "app", pattern: "src/app/**" },
        { type: "features", pattern: "src/features/**" },
        { type: "engine", pattern: "src/engine/**" },
        { type: "shared", pattern: "src/shared/**" },
      ],
    },
    rules: {
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/features/*/components/*", "@/features/*/hooks/*", "@/features/*/stores/*"],
              message: "Import from a feature package's public entrypoint instead of its private internals.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/shared/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/features", "@/features/*", "../features/*", "../../features/*", "../../../features/*"],
              message: "src/shared must not import from src/features.",
            },
            {
              group: ["@/app", "@/app/*", "../app/*", "../../app/*", "../../../app/*"],
              message: "src/shared must not import from src/app.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/engine/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: engineRestrictedPaths,
          patterns: engineRestrictedPatterns,
        },
      ],
    },
  },
  {
    files: ["src/engine/modes/chat/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: engineRestrictedPaths,
          patterns: [
            ...engineRestrictedPatterns,
            {
              group: [
                "@/engine/modes/roleplay/*",
                "@/engine/modes/game/*",
                "../roleplay/*",
                "../game/*",
                "../../roleplay/*",
                "../../game/*",
              ],
              message: "src/engine/modes/chat must not import roleplay or game mode modules.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/engine/modes/roleplay/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: engineRestrictedPaths,
          patterns: [
            ...engineRestrictedPatterns,
            {
              group: [
                "@/engine/modes/chat/*",
                "@/engine/modes/game/*",
                "../chat/*",
                "../game/*",
                "../../chat/*",
                "../../game/*",
              ],
              message: "src/engine/modes/roleplay must not import chat or game mode modules.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/engine/modes/game/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          paths: engineRestrictedPaths,
          patterns: [
            ...engineRestrictedPatterns,
            {
              group: [
                "@/engine/modes/chat/*",
                "@/engine/modes/roleplay/*",
                "../chat/*",
                "../roleplay/*",
                "../../chat/*",
                "../../roleplay/*",
              ],
              message: "src/engine/modes/game must not import chat or roleplay mode modules.",
            },
          ],
        },
      ],
    },
  },
  {
    files: ["src/**/*.{js,jsx,mjs,cjs,ts,tsx}"],
    rules: js.configs.recommended.rules,
  },
  ...tseslint.configs.recommended.slice(1).map((config) => ({
    ...config,
    files: ["src/**/*.{ts,tsx}"],
  })),
  {
    files: ["src/**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-empty-object-type": "off",
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unused-vars": [
        "warn",
        {
          argsIgnorePattern: "^_",
          caughtErrorsIgnorePattern: "^_",
          destructuredArrayIgnorePattern: "^_",
          ignoreRestSiblings: true,
          varsIgnorePattern: "^_",
        },
      ],
      "no-empty-pattern": "off",
      "no-undef": "off",
    },
  },
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/shared/hooks/use-mutation.ts", "src/**/*.{spec,test}.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-restricted-imports": [
        "error",
        {
          paths: [
            {
              name: "@tanstack/react-query",
              importNames: ["useMutation"],
              message: "Use src/shared/hooks/use-mutation instead of importing useMutation directly.",
            },
          ],
        },
      ],
    },
  },
];
