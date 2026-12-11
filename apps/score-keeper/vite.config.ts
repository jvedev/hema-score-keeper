import { defineConfig } from "vite";
import { appBase } from "../../deployment/vite-app-base.mjs";

export default defineConfig({
  base: appBase("score-keeper"),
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
      // The ring and the scoreboard listen on /ws/ring/:token for "reproject" (new bouts, changed planning).
      "/ws": {
        target: "ws://localhost:3001",
        ws: true,
        changeOrigin: true,
      },
    },
  },
});
