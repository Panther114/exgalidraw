import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { BinaryFileData } from "@excalidraw/excalidraw/types";

/*
 * Called by the Excalidraw renderer. See the canvasRaster plugin in vite.config.mts.
 *
 * Excalidraw paints each element into its own canvas and copies that canvas to
 * the board. It paints the canvas again after every zoom step.
 */

/** Whether the canvas of an element is painted on the GPU, and so is lost with it. */
export const onGpu = ({ type }: Pick<ExcalidrawElement, "type">) => type === "image" || type === "text";

/** Pictures up to this many pixels are always painted at the exact size on screen. */
const SHARP_AREA = 4_194_304;

type Config = { imageCache?: Map<string, { image: HTMLImageElement | Promise<HTMLImageElement>; mimeType: BinaryFileData["mimeType"] }> };

/**
 * The zoom at which to paint the canvas of an element. A large picture gets no
 * sharper beyond its own resolution, so its canvas stops growing there and is
 * reused while zooming. A map on a board otherwise took 64 MB on every step.
 */
export function rasterZoom<Zoom extends { value: number }>(element: ExcalidrawElement, zoom: Zoom, config?: Config): Zoom {
  if (element.type !== "image" || !element.fileId || !element.width || !element.height) return zoom;
  const cached = config?.imageCache?.get(element.fileId);
  // An SVG has no resolution of its own.
  if (!cached || cached.image instanceof Promise || cached.mimeType === "image/svg+xml") return zoom;
  const { width, height } = element.crop ?? { width: cached.image.naturalWidth, height: cached.image.naturalHeight };
  if (!width || !height) return zoom;
  const ratio = window.devicePixelRatio;
  const own = Math.max(width / element.width, height / element.height) / ratio;
  const sharp = Math.sqrt(SHARP_AREA / (element.width * element.height)) / ratio;
  const limit = Math.max(own, sharp);
  return zoom.value > limit ? { ...zoom, value: limit } : zoom;
}

/** Keeps an export canvas in software. Shapes are drawn straight onto it, which has the same risk as their own canvases. */
export function softwareCanvas<Target extends { canvas: HTMLCanvasElement }>(target: Target): Target {
  // The first call decides where the canvas lives.
  target.canvas.getContext("2d", { willReadFrequently: true });
  return target;
}
