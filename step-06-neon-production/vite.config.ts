import { cloudflare } from "@cloudflare/vite-plugin";
import { defineConfig } from "vite-plus";

// Builds and runs the Worker described in cloudflare.config.ts (cf dev, cf build, cf deploy).
export default defineConfig({
  plugins: [cloudflare()],
});
