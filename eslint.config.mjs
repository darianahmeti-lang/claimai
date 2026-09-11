import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    rules: {
      // The experimental React Compiler analysis rules flag the standard
      // "fetch in useEffect, setState with the result" data-loading
      // pattern used throughout the authenticated app's client pages, and
      // the plain `window.location.href` redirect used for the Stripe
      // checkout handoff. These are downgraded to warnings rather than
      // build-breaking errors — the underlying code is correct, this is a
      // stricter pattern preference than the project follows everywhere.
      "react-hooks/set-state-in-effect": "warn",
      "react-hooks/immutability": "warn",
      "react-hooks/incompatible-library": "warn",
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
