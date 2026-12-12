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

// Inject custom fonts before Excalidraw initializes
// This ensures CSS @font-face rules are available when Excalidraw tries to use fonts
// Requirements: 1.1, 2.1, 4.1
async function boot() {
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
    void navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`)
      .catch((error) => console.warn("Offline caching could not start.", error));
  }
}

void boot().catch((error) => {
  console.error(error);
  document.getElementById("root")!.textContent = "Exgalidraw could not start. Reload the page to try again.";
});
