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

// Excalidraw repaints every visible shape into its own canvas on each zoom step.
// Rasterizing some rough outlines on the GPU crashes the GPU process of Edge on
// Direct3D (seen on Intel Arc), which blanks the whole board. Keep the canvases
// that receive outlines in software: those of the shapes, and exports, which
// include the board previews. Images and text have no outlines and stay accelerated,
// as do the canvases on screen. rasterZoom also stops large images from being repainted
// at more than their own resolution.
const canvasRaster = {
  name: "exgalidraw-canvas-raster",
  transform(source: string, id: string) {
    id = id.replaceAll("\\", "/");
    if (!id.includes("@excalidraw/excalidraw/dist/") || !id.endsWith(".js") ||
        !source.includes("Unimplemented type") || !source.includes(".fillText(")) return;
    const edits = id.includes("/prod/") ? [
      // The canvas of an element.
      ['s=i.getContext("2d"),a=Ji(e),{width:l,height:c,scale:d}=yg(e,t,n)',
        's=i.getContext("2d",{willReadFrequently:!onGpu(e)}),a=Ji(e),{width:l,height:c,scale:d}=yg(e,t,rasterZoom(e,n,o))'],
      // Reuse it while a zoom step would give the same canvas.
      ["s=i&&i.zoomValue!==r.value&&!o?.shouldCacheIgnoreZoom,",
        "s=i&&i.zoomValue!==r.value&&!o?.shouldCacheIgnoreZoom&&i.scale!==yg(e,t,rasterZoom(e,r,n)).scale,"],
      // Smooth an enlarged canvas. Only one at the exact size may be copied pixel by pixel.
      ["if(!s?.shouldCacheIgnoreZoom&&(!e.angle", "if(!s?.shouldCacheIgnoreZoom&&l.scale===s.zoom.value&&(!e.angle"],
      // The canvas of an export.
      ["{canvas:f,scale:h=1}=a(p,E)", "{canvas:f,scale:h=1}=softwareCanvas(a(p,E))"],
    ] : [
      ['const context = canvas.getContext("2d");\n  const padding = getCanvasPadding(element);',
        'const context = canvas.getContext("2d", { willReadFrequently: !onGpu(element) });\n  const padding = getCanvasPadding(element);'],
      ["cappedElementCanvasSize(\n    element,\n    elementsMap,\n    zoom\n  )",
        "cappedElementCanvasSize(element, elementsMap, rasterZoom(element, zoom, renderConfig))"],
      ["prevElementWithCanvas.zoomValue !== zoom.value && !appState?.shouldCacheIgnoreZoom;",
        "prevElementWithCanvas.zoomValue !== zoom.value && !appState?.shouldCacheIgnoreZoom && " +
        "prevElementWithCanvas.scale !== cappedElementCanvasSize(element, elementsMap, rasterZoom(element, zoom, renderConfig)).scale;"],
      ["!appState?.shouldCacheIgnoreZoom && // angle is 0",
        "!appState?.shouldCacheIgnoreZoom && elementWithCanvas.scale === appState.zoom.value && // angle is 0"],
      ["const { canvas, scale = 1 } = createCanvas(width, height);",
        "const { canvas, scale = 1 } = softwareCanvas(createCanvas(width, height));"],
    ];
    for (const [before, after] of edits) {
      if (source.split(before).length !== 2) throw new Error(`Check the canvas hooks against the Excalidraw renderer: ${before}`);
      source = source.replace(before, () => after);
    }
    const helpers = path.resolve(currentDir, "src/features/editor/lib/shape-raster.ts").replaceAll("\\", "/");
    return `import { onGpu, rasterZoom, softwareCanvas } from ${JSON.stringify(helpers)};\n${source}`;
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
  plugins: [trackedText, canvasRaster, react(), tailwindcss(), localEditorFonts],
  optimizeDeps: { rolldownOptions: { plugins: [trackedText, canvasRaster] } },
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
