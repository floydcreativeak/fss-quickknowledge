import { defineConfig } from "vitest/config";
import preact from "@preact/preset-vite";
import { createHash } from "node:crypto";
import { readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

/** Assets of the support tools' own entries (named after them in rollupOptions.input below). */
const TOOL_ASSET = /^assets\/(tools|location-editor|print-styler|data-editor)-[^/]+$/;

/** Writes dist/precache.json: the files "Save map data on this device" downloads (charts listed separately). */
function precacheList(): Plugin {
  let outDir = "dist";
  return {
    name: "qk-precache",
    apply: "build",
    configResolved(c) { outDir = c.build.outDir; },
    closeBundle() {
      const files: { path: string; size: number }[] = [];
      const walk = (dir: string) => {
        for (const name of readdirSync(dir)) {
          const full = join(dir, name);
          const st = statSync(full);
          if (st.isDirectory()) walk(full);
          else files.push({ path: relative(outDir, full).split("\\").join("/"), size: st.size });
        }
      };
      walk(outDir);
      // Support tools (tools/, data/editor.json) are for the owner, not part of the saved study site.
      const skip = new Set(["sw.js", "precache.json", "data/editor.json"]);
      const app = files.filter((f) => !skip.has(f.path) && !f.path.startsWith("tools/") && !TOOL_ASSET.test(f.path) && !f.path.startsWith("charts/") && !f.path.startsWith("sectional/") && !f.path.endsWith(".map")).sort((a, b) => a.path.localeCompare(b.path));
      const charts = files.filter((f) => f.path.startsWith("charts/") && f.path.endsWith(".pdf")).sort((a, b) => a.path.localeCompare(b.path));
      const version = createHash("sha256").update(JSON.stringify([app, charts])).digest("hex").slice(0, 12);
      writeFileSync(join(outDir, "precache.json"), JSON.stringify({ version, app, charts }));
    },
  };
}

// Relative base + hash routing: the build works under any GitHub Pages project subpath.
export default defineConfig({
  base: "./",
  plugins: [preact(), precacheList()],
  define: {
    __QK_BUILD__: JSON.stringify(process.env.QK_BUILD === "preview" ? "preview" : "public"),
  },
  build: {
    target: "es2020",
    chunkSizeWarningLimit: 1200,
    // Support apps live in tools/ (not linked from the navigation): one HTML entry each.
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL("index.html", import.meta.url)),
        tools: fileURLToPath(new URL("tools/index.html", import.meta.url)),
        "location-editor": fileURLToPath(new URL("tools/location-editor/index.html", import.meta.url)),
        "print-styler": fileURLToPath(new URL("tools/print-styler/index.html", import.meta.url)),
        "data-editor": fileURLToPath(new URL("tools/data-editor/index.html", import.meta.url)),
      },
    },
  },
  test: { include: ["tests/unit/**/*.test.ts"] },
});
