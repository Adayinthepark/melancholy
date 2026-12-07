import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";

const rootDir = import.meta.dirname;

export default defineConfig({
  root: path.resolve(rootDir, "web"),
  publicDir: path.resolve(rootDir, "public"),
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(rootDir, "web/src"),
      "@shared": path.resolve(rootDir, "shared"),
    },
  },
  build: {
    outDir: path.resolve(rootDir, "dist/web"),
    emptyOutDir: true,
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    proxy: {
      "/api": "http://127.0.0.1:3017",
      "/ws": {
        target: "ws://127.0.0.1:3017",
        ws: true,
      },
    },
  },
});
