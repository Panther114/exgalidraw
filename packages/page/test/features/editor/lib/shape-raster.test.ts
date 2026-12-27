import { afterEach, expect, test, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { rasterZoom, softwareCanvas } from "@/features/editor/lib/shape-raster";

afterEach(() => vi.unstubAllGlobals());

const image = (extra = {}) => ({ type: "image", fileId: "f", width: 5000, height: 4000, crop: null, ...extra }) as unknown as ExcalidrawElement;
const config = (naturalWidth: number, naturalHeight: number, mimeType = "image/png") =>
  ({ imageCache: new Map([["f", { image: { naturalWidth, naturalHeight }, mimeType }]]) }) as never;

test("a large picture is painted once at its own resolution however far the board is zoomed in", () => {
  vi.stubGlobal("devicePixelRatio", 2);
  const map = config(3000, 2400);
  expect(rasterZoom(image(), { value: .1 }, map).value).toBe(.1);
  expect(rasterZoom(image(), { value: .5 }, map).value).toBeCloseTo(.3);
  expect(rasterZoom(image(), { value: 4 }, map).value).toBeCloseTo(.3);
  // Half of the picture shown on the same area has half of the pixels.
  expect(rasterZoom(image({ crop: { width: 1500, height: 1200 } }), { value: 4 }, config(6000, 4800)).value).toBeLessThan(.3);
});

test("other elements keep the zoom of the board", () => {
  vi.stubGlobal("devicePixelRatio", 1);
  const zoom = { value: 8 };
  expect(rasterZoom({ type: "ellipse", width: 5000, height: 5000 } as ExcalidrawElement, zoom, config(10, 10))).toBe(zoom);
  // Small pictures keep crisp edges, and an SVG has no resolution of its own.
  expect(rasterZoom(image({ width: 64, height: 64 }), zoom, config(64, 64))).toBe(zoom);
  expect(rasterZoom(image(), zoom, config(10, 10, "image/svg+xml"))).toBe(zoom);
  // The picture is still loading.
  expect(rasterZoom(image(), zoom, { imageCache: new Map() })).toBe(zoom);
});

test("an export canvas is set up in software before anything draws on it", () => {
  const getContext = vi.fn();
  const target = { canvas: { getContext } as unknown as HTMLCanvasElement, scale: 2 };
  expect(softwareCanvas(target)).toBe(target);
  expect(getContext).toHaveBeenCalledWith("2d", { willReadFrequently: true });
});
