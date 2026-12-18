import { defineConfig } from "vite"
import react from "@vitejs/plugin-react"
import tailwindcss from "@tailwindcss/vite"
import { fileURLToPath, URL } from "node:url"

// Local preview only. Do not expose the player's development server to the LAN.
export default defineConfig(({ mode }) => ({
  build: { outDir: mode === "native" ? "dist-native" : "dist" },
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      ...(mode === "native"
        ? {
            "./App": fileURLToPath(
              new URL("./src/native/NativeApp.tsx", import.meta.url),
            ),
          }
        : {}),
      "@": fileURLToPath(new URL("./src", import.meta.url)),
    },
  },
  server: { host: "127.0.0.1", port: 5173, strictPort: true },
  preview: { host: "127.0.0.1", port: 4173, strictPort: true },
}))
