import { useCallback, useEffect, useRef } from "react";
import { atom, useSetAtom } from "jotai";
import type { AppState, BinaryFiles } from "@excalidraw/excalidraw/types";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { dropStash, getRevision, stashCanvas, writeCanvas, type Drawing, type DrawingMetadata } from "../editor/utils/indexdb";
import { canvasContent } from "./workspace-files";

type CanvasContent = Pick<Drawing, "elements" | "appState" | "files">;
type Snapshot = [readonly ExcalidrawElement[], Partial<AppState>, BinaryFiles];
const IDLE_DELAY = 450;
const MAX_DELAY = 2500;
export type SaveStatus = "Saved" | "Saving…" | "Save failed" | "Browser storage is full" | "Newer version exists" | "Board was deleted";

/** Scrolling, zooming and picking tool defaults are not edits of the board. */
const isViewOnly = (content: CanvasContent, saved: CanvasContent) =>
  content.elements === saved.elements && content.files === saved.files &&
  JSON.parse(content.appState).viewBackgroundColor === JSON.parse(saved.appState).viewBackgroundColor;

// Each mounted board has its own Provider. Only the status indicator subscribes.
export const saveStatusAtom = atom<SaveStatus>("Saved");

export function useCanvasSave(drawing: Drawing, onSaved: (record: DrawingMetadata) => void) {
  const setStatus = useSetAtom(saveStatusAtom);
  const revision = useRef(drawing.revision ?? 0);
  const lastSaved = useRef<CanvasContent>(drawing);
  const latest = useRef<Snapshot | undefined>(undefined);
  const stashKey = useRef(crypto.randomUUID());
  const writing = useRef<Snapshot | undefined>(undefined);
  const active = useRef<Promise<boolean> | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const blocked = useRef(false);

  /** Set by the editor: moves text from open inline editors into the scene and queues it. */
  const collect = useRef<(() => void) | undefined>(undefined);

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
    const viewOnly = isViewOnly(content, saved);
    const { files, ...scene } = content;
    setStatus("Saving…");
    writing.current = snapshot;
    active.current = (async () => {
      try {
        const record = await writeCanvas(drawing.id, revision.current,
          files === saved.files ? scene : content, viewOnly);
        if (!record) {
          // A stale viewport or tool preference must not block an incoming scene.
          // Keep the revision stale so the pending refresh can load the committed board.
          if (viewOnly) {
            setStatus("Saved");
            return true;
          }
          blocked.current = true;
          latest.current ??= snapshot;
          setStatus(await getRevision(drawing.id) === undefined ? "Board was deleted" : "Newer version exists");
          return false;
        }
        revision.current = record.revision;
        lastSaved.current = content;
        if (!latest.current) dropStash(stashKey.current);
        setStatus("Saved");
        onSaved(record);
        return true;
      } catch (error) {
        latest.current ??= snapshot;
        setStatus(error instanceof DOMException && error.name === "QuotaExceededError" ? "Browser storage is full" : "Save failed");
        return false;
      } finally {
        active.current = writing.current = undefined;
      }
    })();
    const success = await active.current;
    return success && (latest.current ? flush() : true);
  }, [drawing.id, onSaved, setStatus]);

  /** Saves everything, including text that is still open in an inline editor. */
  const flushAll = useCallback(() => {
    collect.current?.();
    return flush();
  }, [flush]);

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
      if (document.visibilityState === "hidden") void flushAll();
    };
    const preventUnsavedClose = (event: BeforeUnloadEvent) => {
      collect.current?.();
      const snapshot = latest.current ?? writing.current;
      if (!snapshot) return;
      const content = canvasContent(...snapshot);
      const saved = lastSaved.current;
      const { files, ...scene } = content;
      if (!isViewOnly(content, saved)) {
        stashCanvas(stashKey.current, drawing.id, revision.current, files === saved.files ? scene : content);
      }
      void flush();
      event.preventDefault();
    };
    document.addEventListener("visibilitychange", saveWhenHidden);
    window.addEventListener("beforeunload", preventUnsavedClose);
    return () => {
      document.removeEventListener("visibilitychange", saveWhenHidden);
      window.removeEventListener("beforeunload", preventUnsavedClose);
    };
  }, [drawing.id, flush, flushAll]);

  const prime = useCallback((...snapshot: Snapshot) => { lastSaved.current = canvasContent(...snapshot); }, []);
  /** Continues from a version that another window saved. The caller has checked that nothing is pending here. */
  const adopt = useCallback((stored: Drawing) => {
    revision.current = stored.revision ?? 0;
    lastSaved.current = stored;
  }, []);
  return { queue, prime, adopt, flush: flushAll, collect, pending: () => latest.current,
    revision: () => revision.current, busy: () => !!(latest.current || active.current) };
}
