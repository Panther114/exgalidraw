import { useEffect } from "react";
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { onGpu } from "../lib/shape-raster";

/**
 * Repaints the board after the browser restarts its GPU process, which clears
 * every canvas. Excalidraw paints only when something changes, so the board
 * would otherwise stay blank until the next zoom.
 */
export function useCanvasRestore(api: ExcalidrawImperativeAPI | null) {
  useEffect(() => {
    if (!api) return;
    let frame = 0;
    // The event does not bubble. Several canvases are restored at once.
    const repaint = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => api.updateScene({
        // Excalidraw caches the painted canvas by element object. A copy with the same
        // version is painted again without counting as an edit.
        elements: api.getSceneElementsIncludingDeleted().map((element) => onGpu(element) ? { ...element } : element),
        captureUpdate: CaptureUpdateAction.NEVER,
      }));
    };
    document.addEventListener("contextrestored", repaint, true);
    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("contextrestored", repaint, true);
    };
  }, [api]);
}
