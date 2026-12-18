import type { ExcalidrawTextElement } from "@excalidraw/excalidraw/element/types";
import { changeMode, getChanges, hasPending, toRuns } from "./text-changes";

type Wrap = (value: string, font: string, width: number) => { text: string; start: number }[];

/**
 * Runs inside the ordinary Excalidraw text paint pass. The context already
 * carries the element transform, opacity, clipping, font and baseline.
 * Return false to leave the native text paint path untouched.
 */
export function drawChanges(
  context: CanvasRenderingContext2D, element: ExcalidrawTextElement,
  config: { theme: string; isExporting?: boolean }, wrap: Wrap, height: number, baseline: number,
) {
  if (config.isExporting || !changeMode(element)) return false;
  const state = getChanges(element);
  if (!state || !hasPending(state)) return false;

  const normal = context.fillStyle;
  const dark = config.theme === "dark";
  const added = dark ? "#72efac" : "#087442";
  const removed = dark ? "#ff929b" : "#b42332";
  const alignment = element.textAlign === "center" ? 0.5 : element.textAlign === "right" ? 1 : 0;
  const lines = wrap(state.value, context.font, element.autoResize ? Infinity : element.width);
  const rtl = context.canvas.dir === "rtl";
  context.textAlign = rtl ? "right" : "left";
  for (const [index, line] of lines.entries()) {
    const width = context.measureText(line.text).width;
    let x = (element.width - width) * alignment + (rtl ? width : 0);
    const y = index * height + baseline;
    let offset = 0;
    for (const [mark, length] of toRuns(state.marks.slice(line.start, line.start + line.text.length))) {
      const text = line.text.slice(offset, offset + length);
      const advance = context.measureText(text).width * (rtl ? -1 : 1);
      context.fillStyle = mark === "+" ? added : mark === "-" ? removed : normal;
      context.fillText(text, x, y);
      if (mark !== "=") {
        const lineY = y + element.fontSize * (mark === "+" ? 0.09 : -0.3);
        context.fillRect(x, lineY, advance, Math.max(1, element.fontSize / 16));
      }
      offset += length;
      x += advance;
    }
  }
  return true;
}
