import { act, renderHook } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { expect, test } from "vitest";
import { createBoardEdits } from "@/features/workspace/boards-panel";
import { getCanvas, saveDrawing } from "@/features/editor/utils/indexdb";
import { saveStatusAtom, useCanvasSave } from "@/features/workspace/use-canvas-save";
import { newCanvas } from "@/features/workspace/workspace-files";

test("repeated autosaves notify the indicator without rendering the canvas owner", async () => {
  const drawing = newCanvas();
  await saveDrawing(drawing);
  const store = createStore();
  const statuses: string[] = [];
  const unsubscribe = store.sub(saveStatusAtom, () => statuses.push(store.get(saveStatusAtom)));
  const edits = createBoardEdits();
  let renders = 0;
  const { result, unmount } = renderHook(() => {
    renders++;
    return useCanvasSave(drawing, edits.saved);
  }, { wrapper: ({ children }) => <Provider store={store}>{children}</Provider> });
  const initial = renders;
  for (const scrollY of [10, 20]) {
    await act(async () => {
      result.current.queue([], { scrollY }, {});
      expect(await result.current.flush()).toBe(true);
    });
  }
  expect(renders).toBe(initial);
  expect(statuses).toEqual(["Saving…", "Saved", "Saving…", "Saved"]);
  // Scrolling is stored, but it is not an edit that other windows have to load.
  expect(result.current.revision()).toBe(0);
  expect(JSON.parse((await getCanvas(drawing.id))!.appState).scrollY).toBe(20);
  unsubscribe();
  unmount();
});
