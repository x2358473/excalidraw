import { defineConfig } from "vitest/config";
import vue from "@vitejs/plugin-vue";
import AutoImport from "unplugin-auto-import/vite";
import Components from "unplugin-vue-components/vite";
import { ElementPlusResolver } from "unplugin-vue-components/resolvers";

// The console is served by the sync server itself under /admin/, so the build
// output is same-origin and no CORS/API base configuration is needed.
//
// Element Plus is pulled in on demand (components + ElMessage/ElMessageBox and
// their styles) instead of installing the whole library: the full build was
// ~1.5 MB of JS and ~360 KB of CSS, almost all of it unused.
export default defineConfig({
  base: "/admin/",
  plugins: [
    vue(),
    AutoImport({
      dts: false,
      resolvers: [ElementPlusResolver({ importStyle: "css" })],
    }),
    Components({
      dts: false,
      resolvers: [ElementPlusResolver({ importStyle: "css" })],
    }),
  ],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    chunkSizeWarningLimit: 900,
    rollupOptions: {
      output: {
        manualChunks(id) {
          // ECharts is only needed by the overview tab; pinning it to its own
          // chunk keeps ~480 kB out of the shell that renders the login form.
          // Everything else is left to Rollup, which then splits the Element
          // Plus components per view instead of forcing all of them into the
          // initial download.
          if (id.includes("echarts") || id.includes("zrender")) {
            return "echarts";
          }
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5180,
    proxy: {
      "/api": "http://127.0.0.1:3002",
    },
  },
  test: {
    environment: "jsdom",
    include: ["test/**/*.test.js"],
    setupFiles: ["test/setup.js"],
    restoreMocks: true,
    server: {
      // Element Plus components import their own .css, which Node's ESM loader
      // rejects; inlining the package lets Vite handle those imports in tests.
      deps: { inline: ["element-plus"] },
    },
  },
});
