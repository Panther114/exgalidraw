import { sceneCoordsToViewportCoords } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState } from "@excalidraw/excalidraw/types";
import { CODE_LINE_HEIGHT, CODE_PADDING_Y, codeMetrics, codeScale, getCode } from "./code-block";

/** Intercept only side drags. Leave the corners and rotation handle to Excalidraw. */
export function codeEdgeDrag(element: ExcalidrawElement, state: AppState, start: PointerEvent, font: string) {
  const code = getCode(element);
  if (!code || element.locked || state.viewModeEnabled || state.activeTool.type !== "selection" ||
      state.croppingElementId || start.button !== 0 || !start.isPrimary) return;

  const zoom = state.zoom.value;
  const scale = codeScale(element);
  const cos = Math.cos(element.angle);
  const sin = Math.sin(element.angle);
  const center = sceneCoordsToViewportCoords({
    sceneX: element.x + element.width / 2, sceneY: element.y + element.height / 2,
  }, state);
  const dx = start.clientX - center.x;
  const dy = start.clientY - center.y;
  const x = dx * cos + dy * sin;
  const y = dy * cos - dx * sin;
  const halfW = element.width * zoom / 2;
  const halfH = element.height * zoom / 2;
  const tolerance = start.pointerType === "touch" ? 12 : 6;
  const horizontal = Math.abs(Math.abs(x) - halfW) <= tolerance && Math.abs(y) < halfH - tolerance;
  const vertical = Math.abs(Math.abs(y) - halfH) <= tolerance && Math.abs(x) < halfW - tolerance;
  if (!horizontal && !vertical) return;

  const direction = Math.sign(horizontal ? x : y);
  const content = codeMetrics({ ...code, minWidth: undefined, minRows: undefined }, font);
  return (event: PointerEvent) => {
    const mx = event.clientX - start.clientX;
    const my = event.clientY - start.clientY;
    const delta = direction * (horizontal ? mx * cos + my * sin : my * cos - mx * sin) / zoom;
    const width = horizontal ? Math.max(content.width, Math.round((element.width + delta) / scale)) : element.width / scale;
    const rows = Math.round(((element.height + (vertical ? delta : 0)) / scale - 2 * CODE_PADDING_Y) / CODE_LINE_HEIGHT);
    const height = Math.max(content.height, 2 * CODE_PADDING_Y + rows * CODE_LINE_HEIGHT);
    const next = horizontal
      ? { ...code, minWidth: width > content.width ? width : undefined }
      : { ...code, minRows: height > content.height ? rows : undefined };
    // Move the center along the local axis so the opposite edge stays fixed.
    const dw = horizontal ? width * scale - element.width : 0;
    const dh = vertical ? height * scale - element.height : 0;
    const offsetX = direction * (dw * cos - dh * sin) / 2;
    const offsetY = direction * (dh * cos + dw * sin) / 2;
    return {
      code: next, scale: scale * zoom,
      element: { ...element, x: element.x + offsetX - dw / 2, y: element.y + offsetY - dh / 2 },
      changed: Math.abs(dw) + Math.abs(dh) > .01,
      size: { width: element.width + dw, height: element.height + dh },
      preview: {
        left: center.x + offsetX * zoom, top: center.y + offsetY * zoom,
        transform: `translate(-50%, -50%) rotate(${element.angle}rad)`,
      },
    };
  };
}
