// Nimbus TV: movies & shows from your Telegram. Built on Nimbus's storage engine, which lives in
// the nimbus/ submodule (github.com/sadirhossain0/nimbus) and is shared, not copied.
import { copyFileSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import pkg from "./package.json";
import { polyfills, precacheList, releaseNotes } from "./nimbus/vite.shared";

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  base: "./",
  define: { __APP_VERSION__: JSON.stringify(pkg.version), __APP_FLAVOR__: JSON.stringify("tv") },
  // One copy of these for both apps: a second one (nimbus/node_modules) does not know the theme, so what is shared came out white.
  resolve: { dedupe: ["react", "react-dom", "@mui/material", "@mui/icons-material", "@emotion/react", "@emotion/styled", "zustand"], alias: { "@core": r("./nimbus/src/core"), "@config": r("./nimbus/src/config.ts") } },
  plugins: [
    react(),
    precacheList(),
    polyfills(),
    releaseNotes(),
    // Same service worker as Nimbus (streaming, offline); it names its caches per app.
    { name: "copy-sw", apply: "build", writeBundle: () => copyFileSync(r("./nimbus/public/sw.js"), r("./dist/sw.js")) },
    // And in dev, so streaming works there too (without it, videos can't play in `npm run dev`).
    {
      name: "serve-sw",
      apply: "serve",
      configureServer(server) {
        server.middlewares.use("/sw.js", (_req, res) => {
          res.setHeader("Content-Type", "text/javascript");
          res.end(readFileSync(r("./nimbus/public/sw.js")));
        });
      },
    },
  ],
  server: { port: 5174, fs: { allow: ["."] } },
  build: { outDir: "dist", emptyOutDir: true, chunkSizeWarningLimit: 4000, target: "es2020" },
});
