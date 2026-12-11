import path from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";
import { bundledVendorsPlugin } from "./src/registry/bundled-vendors-plugin";

export default defineConfig({
  plugins: [react(), bundledVendorsPlugin(__dirname)],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
  },
});
