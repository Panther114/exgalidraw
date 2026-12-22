import type { ExcalidrawArrowElement, ExcalidrawElement } from "@excalidraw/excalidraw/element/types";

type Point = { x: number; y: number };

function rotate(point: Point, center: Point, angle: number): Point {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dx = point.x - center.x;
  const dy = point.y - center.y;
  return { x: center.x + dx * cos - dy * sin, y: center.y + dx * sin + dy * cos };
}

/** Unrotated bounds. The origin of a line is its first point, not its top-left corner. */
function bounds(element: ExcalidrawElement) {
  if (!("points" in element)) return { left: element.x, top: element.y, right: element.x + element.width, bottom: element.y + element.height };
  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
  for (const [x, y] of element.points) {
    left = Math.min(left, element.x + x);
    right = Math.max(right, element.x + x);
    top = Math.min(top, element.y + y);
    bottom = Math.max(bottom, element.y + y);
  }
  return { left, top, right, bottom };
}

function segmentDistance(point: Point, ax: number, ay: number, bx: number, by: number) {
  const length = (bx - ax) ** 2 + (by - ay) ** 2;
  const t = length ? Math.max(0, Math.min(1, ((point.x - ax) * (bx - ax) + (point.y - ay) * (by - ay)) / length)) : 0;
  return Math.hypot(point.x - ax - t * (bx - ax), point.y - ay - t * (by - ay));
}

/**
 * Whether a press at `point` lands on the visible part of an element. The
 * inside of an unfilled shape is see-through, as it is for Excalidraw, so
 * whatever lies below it stays reachable.
 */
export function covers(element: ExcalidrawElement, point: Point, tolerance: number) {
  const box = bounds(element);
  const center = { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };
  const local = rotate(point, center, -element.angle);
  if (local.x < box.left - tolerance || local.x > box.right + tolerance ||
      local.y < box.top - tolerance || local.y > box.bottom + tolerance) return false;
  if ("points" in element) {
    return element.points.some(([x, y], index) => {
      const [px, py] = element.points[Math.max(0, index - 1)];
      return segmentDistance(local, element.x + px, element.y + py, element.x + x, element.y + y) <= tolerance;
    });
  }
  if (element.type === "frame" || element.type === "magicframe") return false;
  const outlined = element.type === "rectangle" || element.type === "diamond" || element.type === "ellipse";
  if (!outlined) {
    return local.x >= box.left && local.x <= box.right && local.y >= box.top && local.y <= box.bottom;
  }
  const halfW = Math.max(element.width / 2, 1);
  const halfH = Math.max(element.height / 2, 1);
  const dx = Math.abs(local.x - center.x);
  const dy = Math.abs(local.y - center.y);
  // Distance from the outline; negative inside the shape.
  const outside = element.type === "rectangle" ? Math.max(dx - halfW, dy - halfH)
    : element.type === "ellipse" ? (Math.hypot(dx / halfW, dy / halfH) - 1) * Math.min(halfW, halfH)
      : (dx / halfW + dy / halfH - 1) * Math.min(halfW, halfH);
  return outside <= tolerance && (outside >= -tolerance || element.backgroundColor !== "transparent");
}

/**
 * Moves the ends of an arrow that are attached to a box whose size or position
 * changed. An end beside the box keeps its gap; an end inside keeps its
 * relative place. Elbow arrows are routed by Excalidraw and left alone.
 */
export function followBox(arrow: ExcalidrawArrowElement, before: ExcalidrawElement, after: ExcalidrawElement): ExcalidrawArrowElement {
  if (arrow.elbowed || arrow.points.length < 2) return arrow;
  const points = arrow.points.map(([x, y]) => [x, y] as [number, number]);
  const box = bounds(arrow);
  const pivot = { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 };
  const middle = (element: ExcalidrawElement) => ({ x: element.x + element.width / 2, y: element.y + element.height / 2 });
  const stretch = (offset: number, from: number, to: number) => Math.abs(offset) <= from
    ? offset * (from ? to / from : 1) : offset + Math.sign(offset) * (to - from);
  let moved = false;
  for (const [binding, index] of [[arrow.startBinding, 0], [arrow.endBinding, points.length - 1]] as const) {
    if (binding?.elementId !== before.id) continue;
    const end = rotate({ x: arrow.x + points[index][0], y: arrow.y + points[index][1] }, pivot, arrow.angle);
    const from = middle(before);
    const to = middle(after);
    const local = rotate(end, from, -before.angle);
    const target = rotate({
      x: to.x + stretch(local.x - from.x, before.width / 2, after.width / 2),
      y: to.y + stretch(local.y - from.y, before.height / 2, after.height / 2),
    }, to, after.angle);
    const placed = rotate(target, pivot, -arrow.angle);
    points[index] = [placed.x - arrow.x, placed.y - arrow.y];
    moved = true;
  }
  if (!moved) return arrow;
  // The first point of a line is always its origin.
  const [originX, originY] = points[0];
  const next = {
    ...arrow, x: arrow.x + originX, y: arrow.y + originY,
    points: points.map(([x, y]) => [x - originX, y - originY]) as unknown as ExcalidrawArrowElement["points"],
  };
  const size = bounds(next);
  // Rotation pivots about the centre of the bounds, which has just moved.
  const center = { x: (size.left + size.right) / 2, y: (size.top + size.bottom) / 2 };
  const shifted = rotate(center, pivot, arrow.angle);
  return {
    ...next, x: next.x + shifted.x - center.x, y: next.y + shifted.y - center.y,
    width: size.right - size.left, height: size.bottom - size.top,
  };
}
