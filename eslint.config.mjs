import tseslint from "typescript-eslint"

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "**/.next/**",
      "**/out/**",
      "**/coverage/**",
      "**/*.d.ts",
      "bun.lock",
    ],
  },
  ...tseslint.configs.recommended,
  {
    rules: {
      "@typescript-eslint/no-unused-vars": ["warn", { argsIgnorePattern: "^_" }],
      "@typescript-eslint/no-explicit-any": "warn",
      "no-console": "off",
    },
  },
  {
    // The raw header is whatever the caller typed. `middleware/request-id.ts`
    // checks it once; everything else reads the result.
    files: ["apps/api/src/**/*.ts"],
    ignores: ["apps/api/src/middleware/request-id.ts", "**/*.test.ts"],
    rules: {
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "CallExpression[callee.property.name='header'] > Literal[value=/^x-request-id$/i]",
          message: 'Use c.get("requestId"): the header has not been checked.',
        },
      ],
    },
  },
  {
    files: ["apps/api/src/**/*.ts"],
    ignores: ["apps/api/src/lib/validator.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          name: "@hono/zod-validator",
          message: "Import zValidator from lib/validator, so /openapi.json knows the parameters.",
        },
      ],
    },
  },
)
