import path from "node:path";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "wxt";
import { bundledVendorsPlugin } from "./src/registry/bundled-vendors-plugin";

export default defineConfig({
  modules: ["@wxt-dev/module-react"],
  manifestVersion: 3,
  manifest: ({ browser }) => ({
    name: "SubsSlayer",
    short_name: "SubsSlayer",
    description:
      "Local-first free-trial & dark-pattern guard. Zero browsing-history telemetry.",
    version: "0.1.0",
    permissions: ["storage", "alarms", "activeTab"],
    host_permissions: ["http://127.0.0.1/*", "http://localhost/*"],
    icons: {
      16: "icon/16.png",
      32: "icon/32.png",
      48: "icon/48.png",
      128: "icon/128.png",
    },
    ...(browser === "firefox"
      ? {
          browser_specific_settings: {
            gecko: {
              id: "extension@subsslayer.app",
              strict_min_version: "121.0",
              data_collection_permissions: {
                required: ["none"],
              },
            },
          },
        }
      : {}),
  }),
  vite: () => ({
    plugins: [tailwindcss(), bundledVendorsPlugin(__dirname)],
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "src"),
      },
    },
  }),
});
