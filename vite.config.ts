import { defineConfig } from "vite";

export default defineConfig({
  // Tauri prints Rust errors in the same terminal; don't let Vite wipe them.
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
});
