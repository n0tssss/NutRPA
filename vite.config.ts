import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import webExtension from "@samrum/vite-plugin-web-extension";
import { resolve } from "path";

export default defineConfig({
  plugins: [
    vue(),
    webExtension({
      manifest: {
        name: "NutRPA",
        description: "新一代浏览器自动化插件，可视化拖拽搭建流程，无需编码",
        version: "0.1.0",
        manifest_version: 3,
        permissions: ["storage", "activeTab", "scripting", "contextMenus"],
        host_permissions: ["<all_urls>"],
        background: {
          service_worker: "src/background/background.ts",
        },
        action: {
          default_popup: "src/dashboard/index.html",
        },
        content_scripts: [
          {
            js: ["src/content/content.ts"],
            matches: ["<all_urls>"],
            run_at: "document_idle",
          },
        ],
        web_accessible_resources: [
          {
            resources: [
              "assets/*",
              "assets/**/*",
              "assets/src/*",
              "assets/src/**/*",
              "*.js",
              "*.css",
            ],
            matches: ["<all_urls>"],
          },
        ],
      },
    }),
  ],
  resolve: {
    alias: {
      "@": resolve(__dirname, "src"),
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: true,
    rollupOptions: {
      output: {
        // 使用固定文件名，避免每次构建后哈希变化
        entryFileNames: "assets/[name].js",
        chunkFileNames: "assets/[name].js",
        assetFileNames: "assets/[name].[ext]",
      },
    },
  },
});
