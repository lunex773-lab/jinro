import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// 開発時は Vite（:5173）から wrangler dev（:8787）へ /api を中継し、同一オリジンとして扱う（D-020）。
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      "/api": { target: "http://127.0.0.1:8787", ws: true },
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
