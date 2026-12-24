import { defineConfig } from "vite";
import solidPlugin from "vite-plugin-solid";

export default defineConfig({
  base: "/_admin/",
  plugins: [solidPlugin()],
  build: {
    outDir: "dist",
    emptyOutDir: true,
    target: "esnext",
  },
});
