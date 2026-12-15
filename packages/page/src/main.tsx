import React from "react";
import ReactDOM from "react-dom/client";
import { Toaster } from "sonner";
import { Provider } from "jotai";
import { initI18n } from "./locales/locales";
import { injectCustomFonts } from "./lib/font-injector";
import { initFontConfig } from "@excalidraw/excalidraw";
import { getFontConfig } from "excali-shared";

(globalThis as any).EXCALIDRAW_ASSET_PATH = (process.env.EXCALIDRAW_ASSET_PATH) || '';

initI18n();

// Trackpad pinches arrive as Ctrl+wheel. Cancel browser zoom on the original
// event even when an overlay forwards a copy to Excalidraw for canvas zoom.
window.addEventListener("wheel", (event) => {
  if (event.ctrlKey || event.metaKey) event.preventDefault();
}, { capture: true, passive: false });

// Inject custom fonts before Excalidraw initializes
// This ensures CSS @font-face rules are available when Excalidraw tries to use fonts
// Requirements: 1.1, 2.1, 4.1
async function boot() {
  // Chromium can restore a magnified visual viewport on reload. A fresh
  // navigation resets pinch zoom. Only retry reloads, never the replacement.
  const [navigation] = performance.getEntriesByType("navigation") as PerformanceNavigationTiming[];
  if (navigation?.type === "reload" && window.visualViewport && window.visualViewport.scale > 1) {
    const original = location.href;
    if (original.includes("#")) {
      // A fragment alone would keep the same document and its magnification.
      const temporary = new URL(original);
      temporary.searchParams.append("resetViewport", "1");
      history.replaceState(history.state, "", temporary);
    }
    location.replace(original);
    return;
  }

  const config = await injectCustomFonts();
  if (config) {
    initFontConfig({ ...config });
  }

  const root = ReactDOM.createRoot(document.getElementById("root")!);
  if (import.meta.env.EXGALIDRAW_EXTENSION) {
    await import("./index.css");
    const { default: Editor } = await import("./features/editor/components/editor");
    root.render(<React.StrictMode><Provider><Editor /><Toaster /></Provider></React.StrictMode>);
    return;
  }
  const { default: Workspace } = await import("./features/workspace/workspace");
  let codeFont: string | undefined;
  const code = (await getFontConfig())?.code;
  if (code?.type === "custom") {
    try {
      const face = await new FontFace("Exgalidraw Code", new Uint8Array(code.data)).load();
      document.fonts.add(face);
      codeFont = '"Exgalidraw Code", monospace';
    } catch { /* Use the bundled monospace stack if the configured font fails. */ }
  }
  root.render(<><Workspace codeFont={codeFont} /><Toaster /></>);
  if (import.meta.env.PROD && "serviceWorker" in navigator && !("__TAURI_INTERNALS__" in window)) {
    void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`, { updateViaCache: "none" })
      .then((registration) => {
        // Long-lived desktop windows can stage a release without interrupting a draft.
        const check = () => {
          if (!document.hidden && navigator.onLine) void registration.update().catch(() => {});
        };
        window.addEventListener("online", check);
        document.addEventListener("visibilitychange", check);
        window.setInterval(check, 60 * 60 * 1000);
      })
      .catch((error) => console.warn("Offline caching could not start.", error));
  }
}

void boot().catch((error) => {
  console.error(error);
  document.getElementById("root")!.textContent = "Exgalidraw could not start. Reload the page to try again.";
});
