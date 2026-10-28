import { dirname } from "path";
import { fileURLToPath } from "url";
import { FlatCompat } from "@eslint/eslintrc";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const compat = new FlatCompat({
  baseDirectory: __dirname,
});

const eslintConfig = [
  ...compat.extends("next/core-web-vitals", "next/typescript"),
  {
    ignores: [
      "node_modules/**",
      ".next/**",
      "out/**",
      "build/**",
      "vendor/**",
      // Retain exact historical author/reviewer probe bytes. These archives
      // are excluded from runtime images; active src/scripts/tests stay linted.
      "docs/evidence/**",
      "deploy/pilot/gateway/evidence/**",
      "deploy/pilot/services/evidence/**",
      "next-env.d.ts",
    ],
  },
];

export default eslintConfig;
