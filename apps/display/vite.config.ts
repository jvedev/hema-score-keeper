import { defineConfig } from "vite";
import { appBase } from "../../deployment/vite-app-base.mjs";

export default defineConfig({
  base: appBase("display"),
  optimizeDeps: {
    exclude: ["@hema/ui"],
  },
  server: {
    host: true,
    proxy: {
      "/api": {
        target: "http://localhost:3001",
        changeOrigin: true,
      },
      // Screens hear at once when somebody changes what they show.
      "/ws": {
        target: "ws://localhost:3001",
        ws: true,
        changeOrigin: true,
      },
    },
  },
});
