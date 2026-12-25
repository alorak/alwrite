import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: { host: "127.0.0.1", port: 1430, strictPort: true },
  build: { target: "safari17", chunkSizeWarningLimit: 4000 },
  test: { include: ["tests/**/*.test.ts"], environment: "node" },
});
