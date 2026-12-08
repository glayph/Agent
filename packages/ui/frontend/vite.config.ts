import path from "node:path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    host: "0.0.0.0",
    port: 3000,
    allowedHosts: true,
    proxy: {
      "/api": "http://127.0.0.1:3000",
      "/gateway": "http://127.0.0.1:3000",
      "/miki": {
        target: "ws://127.0.0.1:3000",
        ws: true,
      },
    },
  },
})
