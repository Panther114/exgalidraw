import { renderHook, waitFor } from "@testing-library/react";
import { expect, test, vi } from "vitest";
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import { useCanvasRestore } from "@/features/editor/hooks/use-canvas-restore";

test("repaints the unchanged scene once after its canvases are restored", async () => {
  const elements = [{ id: "a", type: "ellipse", isDeleted: true }, { id: "b", type: "image", version: 3 }, { id: "c", type: "text" }];
  const api = { updateScene: vi.fn(), getSceneElementsIncludingDeleted: () => elements };
  const canvases = [0, 1].map(() => document.body.appendChild(document.createElement("canvas")));
  const { unmount } = renderHook(() => useCanvasRestore(api as never));

  for (const canvas of canvases) canvas.dispatchEvent(new Event("contextrestored"));
  await waitFor(() => expect(api.updateScene).toHaveBeenCalledOnce());
  // No undo entry, and the same elements: a repaint is not an edit.
  expect(api.updateScene).toHaveBeenCalledWith({ elements, captureUpdate: CaptureUpdateAction.NEVER });

  // Painted images and text were on the GPU: only a new object makes Excalidraw paint them again.
  const [shape, image, text] = api.updateScene.mock.calls[0][0].elements;
  expect(shape).toBe(elements[0]);
  expect(image).not.toBe(elements[1]);
  expect(text).not.toBe(elements[2]);

  unmount();
  canvases[0].dispatchEvent(new Event("contextrestored"));
  await new Promise((resolve) => setTimeout(resolve, 50));
  expect(api.updateScene).toHaveBeenCalledOnce();
  for (const canvas of canvases) canvas.remove();
});
