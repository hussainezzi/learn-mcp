// The widget build (MCP Apps): each folder in widgets/ (except shared/ and dist/) becomes ONE
// self-contained HTML page, with React, the ext-apps runtime, the CSS and the code all inlined.
// The chat's sandbox blocks loading scripts from anywhere else, so a widget that pulled React from a
// CDN would render blank; inlining everything is what makes it work in Claude and ChatGPT alike.
// scripts/build-widgets.ts runs this once per widget, passing the folder name in WIDGET.
import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite-plus";
import { viteSingleFile } from "vite-plugin-singlefile";

const widget = process.env.WIDGET;
if (!widget) throw new Error("Set WIDGET to a folder name in widgets/ (scripts/build-widgets.ts does this).");

export default defineConfig({
  root: resolve("widgets", widget),          // the widget's index.html lives here
  plugins: [react(), viteSingleFile()],      // React (JSX), then inline every asset into index.html
  build: {
    outDir: resolve("widgets/dist", widget), // widgets/dist/<name>/index.html, read by src/widgets.ts
    emptyOutDir: true,
    target: "es2022",
  },
});
