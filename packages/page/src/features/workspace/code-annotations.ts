export const noteFonts = {
  Excalifont: 'Excalifont, "Segoe Print", cursive',
  Sans: "Arial, sans-serif",
  Serif: "Georgia, serif",
  Mono: "Consolas, monospace",
};

export type Annotation = {
  start: number;
  end: number;
  text: string;
  color: string;
  font: keyof typeof noteFonts;
  mark: "highlight" | "outline";
  ink: string;
  stroke: number;
  opacity: number;
};

export function newAnnotation(start: number, end: number, dark = false): Annotation {
  return { start, end, text: "", color: dark ? "#ffffff" : "#000000", font: "Excalifont",
    mark: "highlight", ink: "#ffd43b", stroke: 2, opacity: 45 };
}

export function validAnnotation(value: Annotation, length: number) {
  return value && Number.isInteger(value.start) && Number.isInteger(value.end) &&
    value.start >= 0 && value.end > value.start && value.end <= length &&
    typeof value.text === "string" && Object.hasOwn(noteFonts, value.font) &&
    ["highlight", "outline"].includes(value.mark) && [value.color, value.ink].every(
      color => typeof color === "string" && /^#[a-f0-9]{6}$/i.test(color)) &&
    [1, 2, 3].includes(value.stroke) && Number.isFinite(value.opacity) && value.opacity >= 0 && value.opacity <= 100;
}

// Track ranges through a textarea edit, including insertion before an annotated line.
export function moveAnnotations(notes: Annotation[], before: string, after: string) {
  let from = 0;
  while (from < before.length && before[from] === after[from]) from++;
  let end = before.length;
  const delta = after.length - before.length;
  while (end > from && end + delta > from && before[end - 1] === after[end + delta - 1]) end--;
  return notes.flatMap(note => {
    if (note.end <= from) return [note];
    if (note.start >= end) return [{ ...note, start: note.start + delta, end: note.end + delta }];
    const start = Math.min(from, note.start);
    const stop = Math.max(end, note.end) + delta;
    return stop > start ? [{ ...note, start, end: stop }] : [];
  });
}

export function noteLayout(notes: Annotation[], lines: string[], measure: (text: string) => number, origin: number,
  padding: number, lineHeight: number) {
  const labels: { x: number; y: number; width: number; note: Annotation }[] = [];
  const marks: { path: string; note: Annotation }[] = [];
  const ctx = document.createElement("canvas").getContext("2d")!;
  let offset = 0;
  const sorted = [...notes].sort((a, b) => a.start - b.start);
  lines.forEach((line, index) => {
    let nextX = -Infinity;
    const top = padding + index * lineHeight;
    for (const note of sorted) {
      if (note.start >= offset + line.length) break;
      if (note.end <= offset) continue;
      const left = origin + measure(line.slice(0, Math.max(0, note.start - offset)));
      const right = origin + measure(line.slice(0, note.end - offset));
      const x = left - 2, y = top + 1, w = right - left + 4;
      // Slightly bowed edges keep the box hand-drawn without jitter between frames.
      const path = `M${x} ${y} q${w / 2} -1.3 ${w} 0 q1 7 0 14 q${-w / 2} -1 ${-w} 0 q-1 -7 0 -14 Z`;
      marks.push({ path, note });
      if (note.text && note.end <= offset + line.length + 1) {
        ctx.font = `8px ${noteFonts[note.font]}`;
        const width = Math.ceil(ctx.measureText(note.text).width) + 2;
        const labelX = Math.max((left + right - width) / 2, nextX);
        labels.push({ x: labelX, y: top + 19, width, note });
        nextX = labelX + width + 5;
      }
    }
    offset += line.length + 1;
  });
  return { labels, marks };
}

export function paintNote(ctx: CanvasRenderingContext2D, note: Annotation, x: number, y: number) {
  ctx.font = `8px ${noteFonts[note.font]}`;
  ctx.textBaseline = "middle";
  ctx.fillStyle = note.color;
  ctx.fillText(note.text, x + 1, y);
}

// SVG images cannot resolve document fonts. Embed just the small label at 4x.
export function labelImage(note: Annotation, width: number) {
  const canvas = document.createElement("canvas");
  canvas.width = width * 4;
  canvas.height = 48;
  const ctx = canvas.getContext("2d")!;
  ctx.scale(4, 4);
  paintNote(ctx, note, 0, 6);
  return canvas.toDataURL();
}
