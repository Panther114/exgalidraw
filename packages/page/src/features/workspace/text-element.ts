import { FONT_FAMILY, convertToExcalidrawElements } from "@excalidraw/excalidraw";
import { getChanges } from "./text-changes";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";

/** The CSS font stack Excalidraw draws a text element with (its own helper is not exported). */
export function textFontFamily(fontFamily: number) {
  const name = Object.entries(FONT_FAMILY).find(([, id]) => id === fontFamily)?.[0];
  if (!name) return "Segoe UI Emoji";
  const generic = fontFamily === FONT_FAMILY.Cascadia || fontFamily === FONT_FAMILY["Comic Shanns"] ? "monospace" : "sans-serif";
  const fallbacks = fontFamily === FONT_FAMILY.Excalifont ? ["Xiaolai", generic, "Segoe UI Emoji"] : [generic, "Segoe UI Emoji"];
  return [name, ...fallbacks].join(", ");
}

let measureContext: CanvasRenderingContext2D | undefined;
function lineWidth(text: string, font: string) {
  measureContext ??= document.createElement("canvas").getContext("2d")!;
  measureContext.font = font;
  return measureContext.measureText(text).width;
}

/**
 * Greedy word wrap for fixed-width text boxes. Excalidraw's own wrapper is
 * not exported, so this approximates it: lines break at spaces, and inside a
 * word only when that word alone is wider than the box.
 */
function wrapText(text: string, font: string, maxWidth: number) {
  const space = lineWidth(" ", font);
  const lines: string[] = [];
  for (const line of text.split("\n")) {
    if (lineWidth(line, font) <= maxWidth) {
      lines.push(line);
      continue;
    }
    let current = "";
    let width = 0;
    const flush = () => {
      lines.push(current.replace(/\s+$/, ""));
      current = "";
      width = 0;
    };
    for (const word of line.split(" ")) {
      const wordWidth = lineWidth(word, font);
      if (current && width + space + wordWidth > maxWidth) flush();
      if (wordWidth <= maxWidth) {
        if (current) width += space;
        current += (current ? " " : "") + word;
        width += wordWidth;
        continue;
      }
      for (const character of word) {
        const characterWidth = lineWidth(character, font);
        if (current && width + characterWidth > maxWidth) flush();
        current += character;
        width += characterWidth;
      }
    }
    lines.push(current.replace(/\s+$/, ""));
  }
  return lines.join("\n");
}

/**
 * A copy of a text element holding new text, re-measured with Excalidraw's
 * own metrics. The top-left corner stays where it was, which is where the
 * change view keeps it while the text grows.
 */
export function withText(element: ExcalidrawElement, text: string, customData: Record<string, unknown> | undefined): ExcalidrawElement {
  if (element.type !== "text") throw new Error("Only text boxes can hold tracked changes.");
  const updated = { ...element, version: element.version + 1, customData, updated: Date.now(),
    versionNonce: crypto.getRandomValues(new Uint32Array(1))[0] >>> 1 };
  const displayed = getChanges({ ...updated, originalText: text })?.value ?? text;
  const previous = getChanges(element)?.value ?? element.originalText;
  // Toggling tracking alone must preserve the original layout exactly.
  if (displayed === previous && text === element.originalText) return updated;
  const wrap = (value: string) => element.autoResize ? value
    : wrapText(value, `${element.fontSize}px ${textFontFamily(element.fontFamily)}`, element.width);
  const wrapped = wrap(displayed);
  const [measured] = convertToExcalidrawElements([{
    id: element.id, type: "text", x: 0, y: 0, text: wrapped, originalText: displayed,
    fontSize: element.fontSize, fontFamily: element.fontFamily, lineHeight: element.lineHeight,
    textAlign: element.textAlign, verticalAlign: element.verticalAlign,
  }], { regenerateIds: false });
  const width = element.autoResize ? measured.width : element.width;
  const height = measured.height;
  // The box rotates about its centre, so growing to the right and down moves
  // that centre by half the growth along the rotated axes.
  const dx = (width - element.width) / 2;
  const dy = (height - element.height) / 2;
  const cos = Math.cos(element.angle);
  const sin = Math.sin(element.angle);
  return {
    ...updated, text: displayed === text ? wrapped : wrap(text), originalText: text, width, height,
    x: element.x + dx * cos - dy * sin - dx,
    y: element.y + dx * sin + dy * cos - dy,
  };
}
