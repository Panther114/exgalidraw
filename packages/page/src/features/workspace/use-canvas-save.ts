import { useCallback, useEffect, useRef } from "react";
import { atom, useSetAtom } from "jotai";
import type { AppState, BinaryFiles } from "@excalidraw/excalidraw/types";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { writeCanvas, type Drawing } from "../editor/utils/indexdb";
import { canvasContent } from "./workspace-files";

type Snapshot = [readonly ExcalidrawElement[], Partial<AppState>, BinaryFiles];
const IDLE_DELAY = 450;
const MAX_DELAY = 2500;
export type SaveStatus = "Saved" | "Saving…" | "Save failed" | "Newer version exists";
// Each mounted board has its own Provider. Only the status indicator subscribes.
export const saveStatusAtom = atom<SaveStatus>("Saved");

export function useCanvasSave(drawing: Drawing, onSaved: (record: Drawing) => void) {
  const setStatus = useSetAtom(saveStatusAtom);
  const revision = useRef(drawing.revision ?? 0);
  const lastSaved = useRef<Pick<Drawing, "elements" | "appState" | "files">>(drawing);
  const latest = useRef<Snapshot | undefined>(undefined);
  const active = useRef<Promise<boolean> | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const blocked = useRef(false);

  const flush = useCallback(async (): Promise<boolean> => {
    clearTimeout(timer.current);
    timer.current = undefined;
    if (blocked.current) return false;
    if (active.current) {
      const success = await active.current;
      return success && (latest.current ? flush() : true);
    }
    const snapshot = latest.current;
    if (!snapshot) return true;
    latest.current = undefined;
    const content = canvasContent(...snapshot);
    const saved = lastSaved.current;
    if (content.elements === saved.elements && content.appState === saved.appState &&
        content.files === saved.files) return true;
    setStatus("Saving…");
    active.current = (async () => {
      try {
        const record = await writeCanvas(drawing.id, revision.current, content);
        if (!record) {
          // A stale viewport or tool preference must not block an incoming scene.
          // Keep the revision stale so the pending refresh can load the committed board.
          if (content.elements === saved.elements && content.files === saved.files &&
              JSON.parse(content.appState).viewBackgroundColor === JSON.parse(saved.appState).viewBackgroundColor) {
            setStatus("Saved");
            return true;
          }
          blocked.current = true;
          latest.current ??= snapshot;
          setStatus("Newer version exists");
          return false;
        }
        revision.current = record.revision!;
        lastSaved.current = content;
        setStatus("Saved");
        onSaved(record);
        return true;
      } catch {
        latest.current ??= snapshot;
        setStatus("Save failed");
        return false;
      } finally {
        active.current = undefined;
      }
    })();
    const success = await active.current;
    return success && (latest.current ? flush() : true);
  }, [drawing.id, onSaved, setStatus]);

  /*
   * Saves wait for a short pause in editing (a drag or a burst of typing
   * produces a change on every frame) but never longer than MAX_DELAY, so
   * serialization and the IndexedDB write stay off the interaction path.
   */
  const firstQueued = useRef(0);
  const queue = useCallback((...snapshot: Snapshot) => {
    latest.current = snapshot;
    if (blocked.current) return;
    const now = performance.now();
    if (!timer.current) firstQueued.current = now;
    clearTimeout(timer.current);
    const delay = Math.max(0, Math.min(IDLE_DELAY, firstQueued.current + MAX_DELAY - now));
    timer.current = setTimeout(() => {
      timer.current = undefined;
      void flush();
    }, delay);
  }, [flush]);

  useEffect(() => {
    const saveWhenHidden = () => {
      if (document.visibilityState === "hidden") void flush();
    };
    const preventUnsavedClose = (event: BeforeUnloadEvent) => {
      if (latest.current || active.current) event.preventDefault();
    };
    document.addEventListener("visibilitychange", saveWhenHidden);
    window.addEventListener("beforeunload", preventUnsavedClose);
    return () => {
      document.removeEventListener("visibilitychange", saveWhenHidden);
      window.removeEventListener("beforeunload", preventUnsavedClose);
    };
  }, [flush]);

  const prime = useCallback((...snapshot: Snapshot) => { lastSaved.current = canvasContent(...snapshot); }, []);
  return { queue, prime, flush, pending: () => latest.current,
    revision: () => revision.current, busy: () => !!(latest.current || active.current) };
}
