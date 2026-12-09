import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

// 開発時は Vite（:5173）から wrangler dev（:8787）へ /api を中継し、同一オリジンとして扱う（D-020）。
export default defineConfig({
  // 画面に出す版。接続テストの結果から、どの版を試したかが分かるようにする（GitHub Actions ではコミットの先頭 7 文字）。
  define: {
    __APP_BUILD__: JSON.stringify((process.env.GITHUB_SHA ?? "local").slice(0, 7)),
  },
  plugins: [
    react(),
    // PWA（D-023 / phase2-plan 2.5）: 一度開けば、通信がなくてもオフラインモードを起動できるようにする。
    VitePWA({
      // 新しい版は「更新」ボタンで反映する（ゲーム中に勝手に再読み込みしない）。
      registerType: "prompt",
      // 登録は画面側（features/pwa）で行う。
      injectRegister: false,
      manifest: {
        name: "WEREWOLF GM",
        short_name: "人狼GM",
        description: "対面人狼の進行アプリ。オフラインでも 1 台を回して遊べます。",
        lang: "ja",
        start_url: "/",
        scope: "/",
        display: "standalone",
        orientation: "portrait",
        background_color: "#06070d",
        theme_color: "#06070d",
        icons: [
          { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
          { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
          {
            src: "/icons/maskable-512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
      },
      workbox: {
        // 画面に必要なファイルをすべて事前に保存する。
        globPatterns: ["**/*.{js,css,html,svg,png,webmanifest}"],
        navigateFallback: "/index.html",
        // API は保存しない（オンラインモードは常にサーバーに問い合わせる）。
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [],
        cleanupOutdatedCaches: true,
      },
    }),
  ],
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
    rolldownOptions: {
      output: {
        // ライブラリ（node_modules）を別ファイルにする。アプリだけを更新したとき、ライブラリ部分は再取得しなくて済む。
        codeSplitting: {
          groups: [
            {
              debugName: "vendor",
              // QR の読み取り（jsqr）は接続テストを開いたときだけ読み込むので、まとめない。
              name: (id: string) =>
                id.includes("node_modules") && !id.includes("jsqr") ? "vendor" : null,
            },
          ],
        },
      },
    },
  },
});
