import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

/** Unit tests for the storefront's pure logic. Pages and components are covered by the Playwright suite in e2e/. */
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL(".", import.meta.url)) } },
  test: { include: ["**/*.test.ts"], exclude: ["node_modules/**", ".next/**", "e2e/**"], environment: "node" },
});
