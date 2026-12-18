/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { createReadStream, existsSync } from "node:fs";
import { cp } from "node:fs/promises";
import tailwindcss from "@tailwindcss/vite";

const buildForExtension = process.env.BUILD_FOR_EXTENSION === "1";
const base = buildForExtension ? "/editor/" : (process.env.EXGALIDRAW_BASE || "/");
const currentDir = path.dirname(fileURLToPath(import.meta.url));
const editorFonts = path.join(currentDir, "node_modules/@excalidraw/excalidraw/dist/prod/fonts");

const localEditorFonts = {
  name: "local-editor-fonts",
  configureServer(server: import("vite").ViteDevServer) {
    server.middlewares.use((request, response, next) => {
      const pathname = new URL(request.url ?? "/", "http://localhost").pathname;
      if (!pathname.startsWith(`${base}fonts/`)) return next();
      const relative = pathname.slice(base.length + "fonts/".length);
      if (!/^[\w-]+\/[\w.-]+\.woff2$/.test(relative)) return next();
      const font = path.join(editorFonts, relative);
      if (!existsSync(font)) return next();
      response.setHeader("Content-Type", "font/woff2");
      createReadStream(font).pipe(response);
    });
  },
  async writeBundle(options: { dir?: string }) {
    if (options.dir) await cp(editorFonts, path.join(options.dir, "fonts"), { recursive: true });
  },
};

// The pinned csp.15 build has no custom text renderer API. Guard just its
// fillText loop so the original caching, z-order and hit testing stay intact.
// Keep both prebundling and production builds on the same paint path.
const trackedText = {
  name: "exgalidraw-tracked-text",
  transform(source: string, id: string) {
    id = id.replaceAll("\\", "/");
    if (!id.includes("@excalidraw/excalidraw/dist/") || !id.endsWith(".js") ||
        !source.includes("Unimplemented type") || !source.includes(".fillText(")) return;
    const production = id.includes("/prod/");
    const loop = production
      ? "for(let d=0;d<s.length;d++)n.fillText(s[d],a,d*l+c);"
      : "for (let index = 0; index < lines.length; index++) {\n          context.fillText(";
    const args = production
      ? "n,e,o,nE,l,c"
      : "context,element,renderConfig,getWrappedTextLines,lineHeightPx,verticalOffset";
    if (!source.includes(loop)) throw new Error("Check the tracked text hook against the Excalidraw renderer.");
    const renderer = path.resolve(currentDir, "src/features/workspace/draw-changes.ts").replaceAll("\\", "/");
    return "import { drawChanges as drawTrackedText } from " + JSON.stringify(renderer) + ";\n" +
      source.replace(loop, "if (!drawTrackedText(" + args + ")) " + loop);
  },
};

// https://vitejs.dev/config/
export default defineConfig({
  base,
  define: {
    "import.meta.env.EXGALIDRAW_EXTENSION": JSON.stringify(buildForExtension),
    "process.env.IS_PREACT": JSON.stringify("false"),
    // remove some code to fit <https://developer.chrome.com/docs/extensions/develop/migrate/remote-hosted-code> requirements
    "window.DISABLE_EMBEDDED": JSON.stringify("true"),
    "window.DISABLE_FONT_CDN": JSON.stringify("true"),
    "process.env.EXCALIDRAW_ASSET_PATH": JSON.stringify(base),
  },
  server: {
    port: 3000,
  },
  resolve: {
    alias: {
      "@": path.resolve(currentDir, "src"),
    },
  },
  plugins: [trackedText, react(), tailwindcss(), localEditorFonts],
  optimizeDeps: { rolldownOptions: { plugins: [trackedText] } },
  test: {
    environment: "happy-dom",
    include: ["test/**/*.test.ts", "test/**/*.test.tsx"],
    setupFiles: ["./test/setup.ts"],
    // The patched tgz + roughjs use extensionless imports; vitest externalizes
    // node_modules by default (strict ESM resolution fails). Inline them so
    // Vite's resolver handles them — required for canvas/v1 real-helpers tests.
    server: {
      deps: { inline: [/@excalidraw\/excalidraw/, /roughjs/] },
    },
    onConsoleLog: (log) => {
      return !(log.includes("[test]") || log.includes("[font-injector]"));
    },
    coverage: {
      include: ["src/**/*.ts"],
      exclude: [
        "src/**/*.d.ts",
        "src/lib/utils.ts",
        "src/locales/**/*",
        "src/features/editor/lib/*.ts",
        "src/features/editor/type.ts",
        "src/features/editor/utils/images.ts",
        "src/features/editor/utils/indexdb.ts",
      ],
    },
  },
});
