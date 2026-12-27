import {
  useCallback, useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState,
  type DragEvent, type MouseEvent, type ReactNode, type Ref,
} from "react";
import { createPortal } from "react-dom";
import {
  CaptureUpdateAction, CommandPalette, Excalidraw, Footer, getSceneVersion, getStrokeWidthByKey, MainMenu, mutateElement,
  restoreElements, Sidebar,
  viewportCoordsToSceneCoords, WelcomeScreen,
} from "@excalidraw/excalidraw";
import type { ExcalidrawElement, ExcalidrawTextElement } from "@excalidraw/excalidraw/element/types";
import type { AppState, BinaryFiles, ExcalidrawImperativeAPI, LibraryItems } from "@excalidraw/excalidraw/types";
import { useAtomValue, useSetAtom } from "jotai";
import type { ThemePreference } from "./use-workspace-theme";
import { toast } from "sonner";
import {
  IconBooks, IconCode, IconFolderOpen, IconLayoutGrid, IconPlus, IconPresentation, IconPresentationOff, IconUpload,
} from "@tabler/icons-react";
import SlideNavbar from "../editor/components/slide-navbar";
import SlideNavigation from "../editor/components/slide-navigation";
import { useCanvasRestore } from "../editor/hooks/use-canvas-restore";
import { useSlide } from "../editor/hooks/use-slide";
import { useUpdateSlides } from "../editor/hooks/use-update-slides";
import { showSlideQuickNavAtom, slideIdOrderListRef } from "../editor/store/presentation";
import { orderAttributeLabel } from "../editor/type";
import { KeyForLibraryItems, getLocalStorage, setLocalStorage } from "../editor/utils/local";
import type { Drawing, DrawingMetadata } from "../editor/utils/indexdb";
import { BrandLogo } from "./brand";
import { InlineName } from "./boards-panel";
import { ChangeEditor } from "./change-editor";
import { getCode, parseFence, renderCode, toPlainText, type CodeBlock } from "./code-block";
import { codeEdgeDrag } from "./code-resize";
import { CodeEditor, CodePreview, CodeProperties, ScrollingCodeSelection } from "./code-editor";
import { PresenterTools, presenterWindowAtom, SlideNotesEditor } from "./presenter";
import { covers, followBox } from "./scene-geometry";
import { withText } from "./text-element";
import {
  acceptAll, changeMode, EMPTY_PENDING, finalText, getChanges, hasPending, plain, rejectAll, withChanges, withoutChanges,
  type ChangeState,
} from "./text-changes";
import { saveStatusAtom, useCanvasSave } from "./use-canvas-save";
import { canvasContent, hasEmbeddedScene, viewKey } from "./workspace-files";

export interface CanvasHandle {
  revision: () => number;
  busy: () => boolean;
  flush: () => Promise<boolean>;
  api: () => ExcalidrawImperativeAPI | null;
  snapshot: () => ReturnType<typeof canvasContent> | undefined;
  /** Shows a version saved by another window, keeping the view and the loaded images. */
  show: (stored: Drawing) => void;
}

export const BOARDS_SIDEBAR = "boards";
const LANGUAGE_KEY = "exgalidraw-code-language";
const MIN_STROKE = .25;
const MAX_STROKE = 32;
const STROKE_KEY = "exgalidraw-stroke-width";

function savedStroke() {
  try {
    const width = Number(localStorage.getItem(STROKE_KEY));
    if (width >= MIN_STROKE && width <= MAX_STROKE) return width;
  } catch { /* Preference only. */ }
  return null;
}

const STROKE_TYPES = new Set<string>(["rectangle", "diamond", "ellipse", "line", "arrow", "freedraw"]);
const strokeElement = (element: ExcalidrawElement) => STROKE_TYPES.has(element.type);

// The slider is quadratic so that the common 0.5–6 px range gets most of its travel.
const toSlider = (width: number) => Math.round(Math.sqrt((width - MIN_STROKE) / (MAX_STROKE - MIN_STROKE)) * 1000);
const fromSlider = (position: number) => {
  const width = MIN_STROKE + (MAX_STROKE - MIN_STROKE) * (position / 1000) ** 2;
  return width < 4 ? Math.round(width * 4) / 4 : width < 10 ? Math.round(width * 2) / 2 : Math.round(width);
};

function StrokeWidth({ value, commit }: { value: number | null; commit: (width: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const submit = (raw: string) => {
    const width = Number(raw);
    if (raw.trim() && Number.isFinite(width)) commit(Math.min(MAX_STROKE, Math.max(MIN_STROKE, width)));
    setDraft(null);
  };
  const shown = draft ?? (value === null ? "" : String(value));
  const position = toSlider(Number(shown) || value || 2);
  const percent = position / 10;
  return <div className="stroke-width">
    <input aria-label="Stroke width slider" type="range" min="0" max="1000" step="1" className="range-input"
      value={position}
      style={{ background: `linear-gradient(to right, var(--color-slider-track) 0%, var(--color-slider-track) ${percent}%, var(--button-bg) ${percent}%, var(--button-bg) 100%)` }}
      onChange={(event) => setDraft(String(fromSlider(Number(event.target.value))))}
      onPointerUp={() => { if (draft !== null) submit(draft); }}
      onKeyUp={() => { if (draft !== null) submit(draft); }}
      onBlur={() => { if (draft !== null) submit(draft); }} />
    <label className="stroke-width-value">
      <input id="stroke-width-number" aria-label="Stroke width in pixels" type="number" min={MIN_STROKE} max={MAX_STROKE}
        step="any" placeholder="Mixed" value={shown}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => { if (draft !== null) submit(draft); }}
        onKeyDown={(event) => {
          event.stopPropagation();
          if (event.key === "Enter") event.currentTarget.blur();
        }} />
      <span aria-hidden>px</span>
    </label>
  </div>;
}

type MenuTarget =
  | { kind: "canvas"; point: { x: number; y: number } }
  | { kind: "text" | "code"; element: ExcalidrawElement };

/** Inserts a host node into Excalidraw's DOM and keeps it attached across re-renders. */
function useHostSlot(enabled: boolean, find: (root: HTMLElement) => { parent: Element; before: Node | null } | null,
  root: HTMLElement | null, tag = "div", className = "") {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const finder = useEffectEvent(find);
  useLayoutEffect(() => {
    if (!enabled || !root) return;
    const node = document.createElement(tag);
    node.className = className;
    let frame = 0;
    const attach = () => {
      frame = 0;
      const place = finder(root);
      if (!place) {
        node.remove();
        setSlot(null);
        return;
      }
      // A slot at the start of its parent is itself returned as firstChild.
      if (node.parentElement !== place.parent ||
          (place.before && place.before !== node && node.nextSibling !== place.before)) {
        place.parent.insertBefore(node, place.before);
      }
      setSlot(node);
    };
    const observer = new MutationObserver(() => { frame ||= requestAnimationFrame(attach); });
    observer.observe(root, { childList: true, subtree: true });
    attach();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      node.remove();
      setSlot(null);
    };
  }, [enabled, root, tag, className]);
  return slot?.isConnected ? slot : null;
}

function BoardTitle({ name, rename }: { name: string; rename: (name: string) => void }) {
  const [editing, setEditing] = useState(false);
  return <div className="board-title">
    {editing
      ? <InlineName className="board-title-input" label="Board name" value={name}
          commit={(value) => { rename(value); setEditing(false); }} cancel={() => setEditing(false)} />
      : <button type="button" className="board-title-button" title="Rename board" aria-label={`Board name: ${name}. Rename`}
          onClick={() => setEditing(true)}>{name}</button>}
  </div>;
}

function SaveIndicator({ save, recover }: {
  save: ReturnType<typeof useCanvasSave>;
  recover: (copy: boolean, content?: ReturnType<typeof canvasContent>) => void;
}) {
  const status = useAtomValue(saveStatusAtom);
  const retry = status === "Save failed" || status === "Browser storage is full";
  const deleted = status === "Board was deleted";
  const failed = retry || deleted || status === "Newer version exists";
  return <div className={failed ? "canvas-save" : "sr-only"} role="status">
    {status}
    {retry && <button onClick={() => void save.flush()}>Retry</button>}
    {failed && <button onClick={() => {
      const snapshot = save.pending();
      recover(true, snapshot && canvasContent(...snapshot));
    }}>Save a copy</button>}
    {status === "Newer version exists" && <button onClick={() => recover(false)}>Reload newer version</button>}
    {deleted && <button onClick={() => recover(false)}>Discard edits</button>}
  </div>;
}

export function CanvasEditor({
  drawing, title, theme, themePreference, changeTheme, codeFont, handle, recover, openFile, importFiles, onSaved,
  boardMenu, exportMenu, settingsMenu, openBoards,
  boardsPanel, boardsOpen, boardsDocked, setBoardsDocked, onBoardsToggle, rename, renameBoard, exportBoard, newBoard,
}: {
  drawing: Drawing;
  title: string;
  theme: AppState["theme"];
  themePreference: ThemePreference;
  changeTheme: (theme: ThemePreference) => void;
  codeFont: string;
  handle: Ref<CanvasHandle>;
  recover: (copy: boolean, content?: ReturnType<typeof canvasContent>) => void;
  openFile: () => void;
  importFiles: (files: File[]) => void;
  onSaved: (drawing: DrawingMetadata) => void;
  boardMenu: ReactNode;
  exportMenu: ReactNode;
  settingsMenu: ReactNode;
  openBoards: () => void;
  boardsPanel: ReactNode;
  boardsOpen: boolean;
  boardsDocked: boolean;
  setBoardsDocked: (docked: boolean) => void;
  onBoardsToggle: (open: boolean) => void;
  rename: (name: string) => void;
  /** Starts renaming, in place or in a dialog. */
  renameBoard: () => void;
  exportBoard: () => void;
  newBoard: () => void;
}) {
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [menu, setMenu] = useState<MenuTarget | null>(null);
  const [editing, edit] = useState<{ element: ExcalidrawElement } | null>(null);
  const [changing, setChanging] = useState<{ element: ExcalidrawTextElement; state: ChangeState } | null>(null);
  const changeOpen = useRef(false);
  const [host, setHost] = useState<HTMLDivElement | null>(null);
  const draft = useRef<() => boolean>(null);
  // A width set in pixels is the default for new shapes until a preset is chosen.
  const strokeWidth = useRef(savedStroke());
  const sized = useRef("");
  const [selection, setSelection] = useState<{ ids: string; width: number | null; stroke: boolean; code?: ExcalidrawElement }>({
    ids: "", width: null, stroke: false,
  });
  type Resize = NonNullable<ReturnType<typeof codeEdgeDrag>>;
  const drag = useRef<{ pointer: number; resize: Resize; original: ExcalidrawElement; hidden: boolean } | null>(null);
  const [preview, setPreview] = useState<ReturnType<Resize> & { pendingURL?: string }>();
  useEffect(() => {
    if (!preview?.pendingURL) return;
    // addFiles starts an asynchronous image load. Keep the final preview over
    // the canvas until the same normalized URL loads and the canvas repaints.
    const image = new Image();
    let frame: number;
    const finish = () => setPreview(current => current === preview ? undefined : current);
    image.onload = () => {
      frame = requestAnimationFrame(() => { frame = requestAnimationFrame(finish); });
    };
    image.onerror = finish;
    image.src = preview.pendingURL;
    return () => {
      image.onload = image.onerror = null;
      cancelAnimationFrame(frame);
    };
  }, [preview]);
  useCanvasRestore(api);
  const save = useCanvasSave(drawing, onSaved);
  const updateSlides = useUpdateSlides();
  const { slides, presentationMode, handleTogglePresentation } = useSlide(api);
  const presenterWindow = useAtomValue(presenterWindowAtom);
  useEffect(() => {
    // Text in an open inline editor belongs to every save, not only to those after it closes.
    save.collect.current = () => {
      if (!api || drag.current || !draft.current?.()) return;
      save.queue(api.getSceneElements(), api.getAppState(), api.getFiles());
    };
    return () => { save.collect.current = undefined; };
  }, [api, save.collect, save.queue]);
  useEffect(() => {
    if (!api) return;
    // Other windows edit the same library.
    const onStorage = (event: StorageEvent) => {
      if (event.key === KeyForLibraryItems) {
        void api.updateLibrary({ libraryItems: getLocalStorage<LibraryItems>(KeyForLibraryItems, []), merge: false });
      }
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [api]);
  const setShowSlides = useSetAtom(showSlideQuickNavAtom);
  const area = useRef<HTMLDivElement>(null);
  const frames = useRef("");
  const interacted = useRef(false);
  const fences = useRef<ExcalidrawElement[]>([]);
  // Fences that stay text: those present on opening, and those restored by undoing a conversion.
  const keptFences = useRef(new Map<string, string>());
  const lastChange = useRef<{
    version: number; count: number; view: string; files?: BinaryFiles; tool: string; editing?: string;
    selected?: AppState["selectedElementIds"];
  }>({ version: -1, count: -1, view: "", tool: "" });
  useLayoutEffect(() => setHost(area.current), []);

  const strokeSlot = useHostSlot(selection.stroke && !presentationMode, (root) => {
    const fieldset = root.querySelector('[data-testid="strokeWidth-thin"]')?.closest("fieldset");
    return fieldset ? { parent: fieldset, before: null } : null;
  }, host, "div", "workspace-stroke-slot");
  const codeSlot = useHostSlot(!!selection.code && !presentationMode, (root) => {
    const panel = root.querySelector<HTMLElement>(".properties-content .selected-shape-actions") ??
      root.querySelector<HTMLElement>('[data-viewport-ui-name="stylesPanel"]:not(.compact-shape-actions-island) .panelColumn') ??
      root.querySelector<HTMLElement>('[data-viewport-ui-name="stylesPanel"]:not(.compact-shape-actions-island)');
    return panel ? { parent: panel, before: panel.firstChild } : null;
  }, host, "div", "workspace-code-slot");
  const menuSlot = useHostSlot(!!menu, (root) => {
    const list = root.querySelector("ul.context-menu");
    return list ? { parent: list, before: list.firstChild } : null;
  }, host, "li", "workspace-menu-items");
  const toolSlot = useHostSlot(!presentationMode, (root) => {
    const row = root.querySelector(".App-toolbar .Stack_horizontal");
    const dividers = row?.querySelectorAll(":scope > .App-toolbar__divider");
    const divider = dividers?.[dividers.length - 1];
    return row && divider ? { parent: row, before: divider } : null;
  }, host, "div", "workspace-code-tool");

  useEffect(() => () => {
    slideIdOrderListRef.current = null;
  }, []);
  useEffect(() => {
    const markInteraction = () => { interacted.current = true; };
    window.addEventListener("paste", markInteraction, true);
    return () => window.removeEventListener("paste", markInteraction, true);
  }, []);
  const initialData = useMemo(() => {
    const appState = JSON.parse(drawing.appState);
    return {
      elements: restoreElements(JSON.parse(drawing.elements), null),
      appState: { ...appState, ...(boardsOpen ? { openSidebar: { name: BOARDS_SIDEBAR } } : {}) },
      files: JSON.parse(drawing.files),
      libraryItems: getLocalStorage<LibraryItems>(KeyForLibraryItems, []),
      scrollToContent: appState.scrollX === undefined,
    };
    // The sidebar state is read once when the board opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawing]);

  useImperativeHandle(handle, () => ({
    revision: save.revision,
    busy: () => !!drag.current || save.busy() || !!editing || !!changing || presentationMode || !!api?.getAppState().editingTextElement,
    flush: save.flush,
    api: () => api,
    snapshot: () => {
      save.collect.current?.();
      const snapshot = save.pending();
      if (snapshot) return canvasContent(...snapshot);
      return api ? canvasContent(api.getSceneElements(), api.getAppState(), api.getFiles()) : undefined;
    },
    show: (stored) => {
      if (!api) return;
      save.adopt(stored);
      // As on opening: what the editor reports next is the stored board, not an edit, and
      // a fence that the other window left as text stays text here.
      interacted.current = false;
      lastChange.current = { ...lastChange.current, version: -1 };
      const current = new Map(api.getSceneElementsIncludingDeleted().map((element) => [element.id, element]));
      // An element that did not change stays the same object, so its painted canvas is reused.
      const incoming = restoreElements(JSON.parse(stored.elements), null) as ExcalidrawElement[];
      const elements = incoming.map((element) => {
        const shown = current.get(element.id);
        current.delete(element.id);
        return shown && shown.version === element.version && shown.versionNonce === element.versionNonce ? shown : element;
      });
      // Removed elements stay as deleted ones, at their place in the order, so that undo still finds them.
      for (const element of current.values()) {
        elements.push(element.isDeleted ? element : { ...element, isDeleted: true, version: element.version + 1 });
      }
      elements.sort((a, b) => (a.index ?? "") < (b.index ?? "") ? -1 : (a.index ?? "") > (b.index ?? "") ? 1 : 0);
      api.updateScene({
        elements, appState: { viewBackgroundColor: JSON.parse(stored.appState).viewBackgroundColor },
        captureUpdate: CaptureUpdateAction.NEVER,
      });
      const loaded = api.getFiles();
      if (elements.some((element) => !element.isDeleted && element.type === "image" && element.fileId && !loaded[element.fileId])) {
        api.addFiles(Object.values(JSON.parse(stored.files) as BinaryFiles).filter((file) => !loaded[file.id]));
      }
    },
  }), [api, save, editing, changing, presentationMode]);

  const updateElement = (element: ExcalidrawElement, opacity?: number) => {
    if (!api) return;
    const elements = api.getSceneElementsIncludingDeleted();
    const previous = elements.find((old) => old.id === element.id && !old.isDeleted);
    if (!previous) throw new Error("The canvas element is no longer available.");
    const changeType = previous.type !== element.type;
    const id = changeType ? crypto.randomUUID() : element.id;
    const next = { ...element, id, link: previous.link, opacity: opacity ?? previous.opacity, boundElements: previous.boundElements };
    const resized = next.x !== previous.x || next.y !== previous.y || next.width !== previous.width || next.height !== previous.height;
    const labels = new Map<string, { x: number; y: number }>();
    const updated = elements.flatMap((old): ExcalidrawElement[] => {
      if (old.id === previous.id) {
        return changeType ? [{ ...old, isDeleted: true, index: null, version: old.version + 1 }, next] : [next];
      }
      if (old.type !== "arrow" || old.isDeleted || (!changeType && !resized) ||
          (old.startBinding?.elementId !== previous.id && old.endBinding?.elementId !== previous.id)) return [old];
      const arrow = followBox(old, previous, next);
      labels.set(old.id, { x: arrow.x + arrow.width / 2 - old.x - old.width / 2, y: arrow.y + arrow.height / 2 - old.y - old.height / 2 });
      return [{
        ...arrow,
        startBinding: old.startBinding?.elementId === previous.id ? { ...old.startBinding, elementId: id } : old.startBinding,
        endBinding: old.endBinding?.elementId === previous.id ? { ...old.endBinding, elementId: id } : old.endBinding,
        version: old.version + 1, versionNonce: crypto.getRandomValues(new Uint32Array(1))[0] >>> 1,
      }];
    });
    api.updateScene({
      elements: labels.size ? updated.map((item) => {
        const shift = item.type === "text" && item.containerId ? labels.get(item.containerId) : undefined;
        return shift ? { ...item, x: item.x + shift.x, y: item.y + shift.y, version: item.version + 1 } : item;
      }) : updated,
      appState: { selectedElementIds: { [id]: true }, selectedGroupIds: {} },
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    return next;
  };

  const updateCode = (element: ExcalidrawElement, code: CodeBlock) => {
    if (!api) return;
    const { image, file } = renderCode(element, code, codeFont);
    // Excalidraw only starts caching files already referenced by the scene.
    const next = updateElement(image as ExcalidrawElement, element.opacity);
    api.addFiles([file]);
    try { localStorage.setItem(LANGUAGE_KEY, code.language); } catch { /* Preference only. */ }
    return next;
  };

  /** Opens the change view of a text box whose change mode is on. */
  const openChanges = useCallback((element: ExcalidrawElement) => {
    if (element.type !== "text" || element.containerId || element.locked || !changeMode(element) || changeOpen.current) return;
    changeOpen.current = true;
    setChanging({ element, state: getChanges(element) ?? plain(element.originalText ?? element.text) });
  }, []);

  const closeChanges = useCallback(() => {
    changeOpen.current = false;
    setChanging(null);
  }, []);

  /** Writes the final text of a text box and its tracked history back to the scene. */
  const commitChanges = (element: ExcalidrawElement, state: ChangeState) => {
    const latest = api?.getSceneElements().find((item) => item.id === element.id);
    if (!latest) throw new Error("The canvas element is no longer available.");
    if (!state.value) return removeElement(latest.id);
    updateElement(withText(latest, finalText(state) || EMPTY_PENDING, withChanges(latest.customData, state)));
  };

  /** Turning change mode off accepts every pending change: the text stays as edited. */
  const setChangeMode = (element: ExcalidrawElement, enabled: boolean) => {
    if (element.type !== "text") return;
    const state = getChanges(element) ?? plain(element.originalText ?? element.text);
    if (!enabled && !finalText(state)) return removeElement(element.id);
    updateElement(withText(element, finalText(state), enabled
      ? withChanges(element.customData, state) : withoutChanges(element.customData)));
  };

  const reviewChanges = (element: ExcalidrawElement, review: (state: ChangeState) => ChangeState) => {
    const state = getChanges(element);
    if (!state) return;
    const next = review(state);
    if (!next.value) return removeElement(element.id);
    updateElement(withText(element, next.value, withChanges(element.customData, next)));
  };

  const removeElement = (id: string) => {
    if (!api) return;
    api.updateScene({
      elements: api.getSceneElementsIncludingDeleted().map((element) => element.id === id
        ? { ...element, isDeleted: true, version: element.version + 1 } : element),
      appState: { selectedElementIds: {} },
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
  };

  const defaultLanguage = (): CodeBlock["language"] => {
    try {
      const saved = localStorage.getItem(LANGUAGE_KEY);
      if (saved) return saved as CodeBlock["language"];
    } catch { /* Use the default language. */ }
    return "python";
  };

  /** Inserts an empty code block at a scene point (default: near the viewport centre) and opens the editor. */
  const insertCode = (point?: { x: number; y: number }) => {
    if (!api || presentationMode) return;
    interacted.current = true;
    const state = api.getAppState();
    const at = point ?? viewportCoordsToSceneCoords({
      clientX: state.offsetLeft + state.width / 2 - 160 * state.zoom.value,
      clientY: state.offsetTop + state.height / 2 - 60 * state.zoom.value,
    }, state);
    const base = {
      id: crypto.randomUUID(), type: "image", x: at.x, y: at.y, width: 0, height: 0, angle: 0,
      groupIds: [], frameId: null, locked: false, index: null, version: 1, customData: undefined,
    } as unknown as ExcalidrawElement;
    try {
      const { image, file } = renderCode(base, {
        source: "", language: defaultLanguage(), theme: "auto", lineNumbers: true,
      }, codeFont);
      api.updateScene({
        elements: [...api.getSceneElementsIncludingDeleted(), image as ExcalidrawElement],
        appState: { selectedElementIds: { [image.id]: true }, selectedGroupIds: {} },
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
      api.addFiles([file]);
      api.setActiveTool({ type: "selection" });
      edit({ element: image as ExcalidrawElement });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Could not insert a code block.");
    }
  };

  /** Converts text typed as a Markdown fence ("```py …") into a code block once editing ends. */
  const convertFences = useEffectEvent(() => {
    const pending = fences.current;
    fences.current = [];
    for (const element of pending) {
      if (element.type !== "text") continue;
      // Undoing the conversion brings this text back. It then stays as it is.
      keptFences.current.set(element.id, element.originalText);
      const fence = parseFence(element.originalText ?? element.text);
      if (!fence) continue;
      try {
        updateCode(element, { ...fence, theme: "auto", lineNumbers: true });
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Could not create the code block.");
      }
    }
  });

  const onChange = useCallback((elements: readonly ExcalidrawElement[], state: AppState, files: BinaryFiles) => {
    /*
     * Excalidraw calls onChange for every appState update (pointer, hover,
     * scroll). Element-derived work only runs when the scene version or the
     * selection changes, which keeps large scenes responsive.
     */
    // Never autosave the temporarily hidden image during an edge drag.
    if (drag.current) return;
    const native = state.editingTextElement;
    if (native && !changeOpen.current && !native.locked && changeMode(native)) {
      const element = elements.find((item) => item.id === native.id);
      if (element && changeMode(element)) {
        // Excalidraw opened its own editor (a click on a selected box, or the text
        // tool). Close it once it exists and swap in the change view.
        queueMicrotask(() => {
          if (changeOpen.current) return;
          area.current?.querySelector(".excalidraw-wysiwyg")?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
          openChanges(element);
        });
      }
    }
    const drawn = state.newElement as ExcalidrawElement | null;
    if (drawn && drawn.id !== sized.current && strokeElement(drawn)) {
      sized.current = drawn.id;
      if (strokeWidth.current !== null) mutateElement(drawn, new Map() as never, { strokeWidth: strokeWidth.current });
    }
    const version = getSceneVersion(elements);
    const view = viewKey(state);
    const tool = `${state.activeTool.type}:${state.currentItemStrokeWidthKey}`;
    const last = lastChange.current;
    const sceneChanged = version !== last.version || elements.length !== last.count;
    const selectionChanged = state.selectedElementIds !== last.selected;
    if (!state.isLoading && (sceneChanged || view !== last.view || files !== last.files)) {
      if (interacted.current) save.queue(elements, state, files);
      else save.prime(elements, state, files);
    }
    const editingText = state.editingTextElement?.id;
    const typed = last.editing && !editingText ? last.editing : undefined;
    lastChange.current = {
      version, count: elements.length, selected: state.selectedElementIds, view, files, tool, editing: editingText,
    };
    if (!sceneChanged && !selectionChanged && !typed && tool === last.tool) return;

    const map = new Map<string, ExcalidrawElement>();
    let frameKey = "";
    const fenced: ExcalidrawElement[] = [];
    for (const element of elements) {
      if (element.isDeleted) continue;
      if (state.selectedElementIds[element.id]) map.set(element.id, element);
      if (element.type === "frame" || element.frameId) frameKey += `${element.id}:${element.versionNonce},`;
      if ((sceneChanged || typed) && element.type === "text" && !element.containerId && !element.locked && !changeMode(element) &&
          element.id !== editingText && element.originalText?.trimStart().startsWith("```")) {
        if (last.version === -1) keptFences.current.set(element.id, element.originalText);
        else if (keptFences.current.get(element.id) !== element.originalText) fenced.push(element);
      }
    }
    if (fenced.length && interacted.current && !state.editingTextElement) {
      fences.current = fenced;
      setTimeout(convertFences);
    }
    const selected = Object.keys(state.selectedElementIds).flatMap((id) => map.get(id) ?? []);
    const strokes = selected.filter(strokeElement);
    const drawing = !selected.length && STROKE_TYPES.has(state.activeTool.type);
    const width = drawing
      ? strokeWidth.current ?? getStrokeWidthByKey(state.activeTool.type as ExcalidrawElement["type"], state.currentItemStrokeWidthKey)
      : strokes.length && strokes.every((element) => element.strokeWidth === strokes[0].strokeWidth) ? strokes[0].strokeWidth : null;
    const ids = selected.map((element) => element.id).join(" ");
    const code = selected.length === 1 && getCode(selected[0]) ? selected[0] : undefined;
    const stroke = drawing || strokes.length > 0;
    setSelection((old) => old.ids === ids && old.width === width && old.stroke === stroke &&
        old.code?.id === code?.id && old.code?.versionNonce === code?.versionNonce
      ? old : { ids, width, code, stroke });
    if (frameKey !== frames.current) {
      frames.current = frameKey;
      updateSlides(elements.filter((element) => !element.isDeleted), files);
    }
  }, [openChanges, save.queue, save.prime, updateSlides]);

  const hit = (event: MouseEvent) => {
    if (!api || presentationMode || !(event.target instanceof HTMLCanvasElement)) return;
    const point = viewportCoordsToSceneCoords({ clientX: event.clientX, clientY: event.clientY }, api.getAppState());
    const tolerance = 8 / api.getAppState().zoom.value;
    return { point, element: api.getSceneElements().findLast((element) => covers(element, point, tolerance)) };
  };

  const redropped = useRef(false);
  /** Opens dropped drawings as boards. Excalidraw would replace the current board with them. */
  const onDrop = (event: DragEvent) => {
    interacted.current = true;
    if (redropped.current) return;
    const files = Array.from(event.dataTransfer.files);
    const drawings = files.filter((file) => /\.(excalidraw|zip)$/i.test(file.name));
    if (drawings.length) {
      event.preventDefault();
      event.stopPropagation();
      importFiles(drawings);
      return;
    }
    const [picture] = files;
    if (files.length !== 1 || !(/\.(png|svg)$/i.test(picture.name) || /^image\/(png|svg)/.test(picture.type))) return;
    // Only the content tells a plain picture from an exported drawing.
    event.preventDefault();
    event.stopPropagation();
    const { target } = event;
    const { clientX, clientY } = event;
    void hasEmbeddedScene(picture).catch(() => false).then((embedded) => {
      if (embedded) return importFiles([picture]);
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(picture);
      redropped.current = true;
      target.dispatchEvent(new window.DragEvent("drop", { bubbles: true, cancelable: true, clientX, clientY, dataTransfer }));
      redropped.current = false;
    });
  };

  const startPresentation = () => {
    if (!presentationMode) void area.current?.requestFullscreen?.().catch(() => {});
    else if (document.fullscreenElement === area.current) void document.exitFullscreen();
    handleTogglePresentation();
  };
  const closePresentation = useEffectEvent(() => {
    // Opening the presenter window also leaves full screen.
    if (!document.fullscreenElement && !presenterWindow) handleTogglePresentation();
  });
  useEffect(() => {
    if (!presentationMode) return;
    const exitIfNeeded = () => closePresentation();
    document.addEventListener("fullscreenchange", exitIfNeeded);
    return () => {
      document.removeEventListener("fullscreenchange", exitIfNeeded);
      if (document.fullscreenElement === area.current) void document.exitFullscreen();
    };
  }, [presentationMode]);

  const closeMenu = () => {
    api?.updateScene({ appState: { contextMenu: null } });
    setMenu(null);
  };
  const menuItem = (label: string, action: () => void, shortcut = "") =>
    <button type="button" className="context-menu-item" role="menuitem" onClick={() => {
      closeMenu();
      try { action(); } catch (error) { toast.error(error instanceof Error ? error.message : "The action failed."); }
    }}>
      <div className="context-menu-item__label">{label}</div>
      <kbd className="context-menu-item__shortcut">{shortcut}</kbd>
    </button>;
  const setDragOpacity = (element: ExcalidrawElement, opacity: number) => {
    if (!api) return;
    api.updateScene({
      elements: api.getSceneElementsIncludingDeleted().map(old => old.id === element.id
        ? { ...element, opacity, version: old.version + 1, versionNonce: crypto.getRandomValues(new Uint32Array(1))[0] >>> 1 }
        : old),
      captureUpdate: CaptureUpdateAction.EVENTUALLY,
    });
  };
  const cancelDrag = () => {
    if (drag.current?.hidden) setDragOpacity(drag.current.original, drag.current.original.opacity);
    drag.current = null;
    setPreview(undefined);
  };

  const menuElement = menu && menu.kind !== "canvas" ? menu.element : null;
  const menuCode = menuElement && getCode(menuElement);
  const tracked = menuElement && changeMode(menuElement) && getChanges(menuElement);
  const pending = tracked && hasPending(tracked);

  return <div className="canvas-host" ref={area} data-code-selected={!!selection.code}
    onWheelCapture={event => {
      interacted.current = true;
      if (drag.current) event.stopPropagation();
      else if (preview) setPreview(undefined);
    }}
    onDropCapture={onDrop}
    onPasteCapture={() => { interacted.current = true; }}
    onKeyDownCapture={(event) => {
      interacted.current = true;
      if (drag.current) {
        event.stopPropagation();
        event.preventDefault();
        if (event.key === "Escape") cancelDrag();
        return;
      }
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("input, textarea, select, dialog, [contenteditable]")) return;
      if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey && event.code === "KeyC") {
        event.preventDefault();
        event.stopPropagation();
        insertCode();
        return;
      }
      if (event.key === "Enter" && api && !presentationMode && !changeOpen.current && !target?.closest("button")) {
        // Excalidraw opens its own editor on Enter; a box in change mode opens the change view.
        const selected = api.getAppState().selectedElementIds;
        const ids = Object.keys(selected).filter((id) => selected[id]);
        const element = ids.length === 1 ? api.getSceneElements().find((item) => item.id === ids[0]) : undefined;
        if (element && changeMode(element)) {
          event.preventDefault();
          event.stopPropagation();
          openChanges(element);
          return;
        }
      }
      if (event.key === "Enter" && selection.code && !target?.closest("button")) {
        event.preventDefault();
        event.stopPropagation();
        edit({ element: selection.code });
      }
    }}
    onClickCapture={(event) => {
      if (!(event.target instanceof Element) || !event.target.closest('[data-testid^="strokeWidth-"]')) return;
      strokeWidth.current = null;
      try { localStorage.removeItem(STROKE_KEY); } catch { /* Preference only. */ }
      // The preset may be the one that is already active, which changes no state.
      requestAnimationFrame(() => {
        if (!api) return;
        lastChange.current.tool = "";
        onChange(api.getSceneElementsIncludingDeleted(), api.getAppState(), api.getFiles());
      });
    }}
    onPointerDownCapture={(event) => {
      interacted.current = true;
      if (preview && !drag.current) setPreview(undefined);
      if (!(event.target instanceof Element) || !event.target.closest(".context-menu")) setMenu(null);
      if (!api || !selection.code || editing || presentationMode || drag.current ||
          !(event.target instanceof HTMLCanvasElement)) return;
      const resize = codeEdgeDrag(selection.code, api.getAppState(), event.nativeEvent, codeFont);
      if (!resize) return;
      event.preventDefault();
      event.stopPropagation();
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current = { pointer: event.pointerId, resize, original: selection.code, hidden: false };
    }}
    onPointerMoveCapture={(event) => {
      if (drag.current?.pointer !== event.pointerId) return;
      event.stopPropagation();
      const result = drag.current.resize(event.nativeEvent);
      // Only the preview should paint during a drag. Keep the original
      // dimensions intact for cancellation and for the final undo entry.
      if (!drag.current.hidden) {
        setDragOpacity(drag.current.original, 0);
        drag.current.hidden = true;
      }
      setPreview(result);
    }}
    onLostPointerCapture={(event) => {
      if (drag.current?.pointer !== event.pointerId) return;
      cancelDrag();
    }}
    onPointerUpCapture={(event) => {
      if (drag.current?.pointer !== event.pointerId) return;
      event.stopPropagation();
      const result = drag.current.resize(event.nativeEvent);
      if (!result.changed) return cancelDrag();
      try {
        const current = api?.getSceneElements().find(item => item.id === result.element.id);
        const next = updateCode({ ...result.element, version: current?.version ?? result.element.version }, result.code);
        drag.current = null;
        const pendingURL = next?.type === "image" && next.fileId ? api?.getFiles()[next.fileId]?.dataURL : undefined;
        setPreview(pendingURL ? { ...result, pendingURL } : undefined);
      } catch (error) {
        cancelDrag();
        toast.error(error instanceof Error ? error.message : "Could not resize the code block.");
      }
    }}
    onContextMenuCapture={(event) => {
      const result = hit(event);
      if (!result) return setMenu(null);
      const { element, point } = result;
      if (!element) setMenu({ kind: "canvas", point });
      else if (element.locked) setMenu(null);
      else if (getCode(element)) setMenu({ kind: "code", element });
      else if (element.type === "text" && !element.containerId) setMenu({ kind: "text", element });
      else setMenu(null);
    }}
    onDoubleClickCapture={(event) => {
      const element = hit(event)?.element;
      if (element && !element.locked && getCode(element)) {
        event.preventDefault();
        event.stopPropagation();
        edit({ element });
      } else if (element && changeMode(element)) {
        event.preventDefault();
        event.stopPropagation();
        openChanges(element);
      }
    }}>
    <div className="canvas-body">
      <Excalidraw initialData={initialData} onExcalidrawAPI={setApi} onChange={onChange}
        imageOptions={{ maxWidthOrHeight: Infinity, maxFileSizeBytes: Infinity }}
        aiEnabled={false} langCode="en" theme={theme} onThemeChange={changeTheme}
        showDeprecatedFonts={false} isCollaborating={false} detectScroll
        UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, export: false } }}
        onLibraryChange={(items) => {
          // Writing an unchanged library would echo between windows.
          if (localStorage.getItem(KeyForLibraryItems) === JSON.stringify(items)) return;
          try { setLocalStorage(KeyForLibraryItems, items); }
          catch { window.dispatchEvent(new Event("exgalidraw-library-error")); }
        }}
        renderTopLeftUI={(_, state) => state.viewModeEnabled || presentationMode
          ? null : <BoardTitle key={drawing.id} name={title} rename={rename} />}
        renderTopRightUI={(isMobile, state) => presentationMode
          ? <button type="button" className="workspace-exit-presentation" onClick={startPresentation}>
              <IconPresentationOff size={16} /> Exit presentation
            </button>
          : state.viewModeEnabled ? null
            : <div className="workspace-top-right">
                {isMobile && <button type="button" className="workspace-mobile-code" title="Insert code block" aria-label="Insert code block"
                  onClick={() => insertCode()}><IconCode size={20} stroke={1.5} /></button>}
                <Sidebar.Trigger name={BOARDS_SIDEBAR} title="Boards" icon={<IconLayoutGrid size={20} stroke={1.5} />} />
                {isMobile && <Sidebar.Trigger name="default" tab="library" title="Library"
                  icon={<IconBooks size={20} stroke={1.5} />} />}
              </div>}
      >
        <MainMenu>
          {boardMenu}
          <MainMenu.Separator />
          <MainMenu.Item icon={<IconFolderOpen size={16} />} onSelect={openFile} shortcut="Ctrl+O">Open</MainMenu.Item>
          {exportMenu}
          <MainMenu.Item icon={<IconCode size={16} />} onSelect={() => insertCode()} shortcut="Alt+C">
            Insert code block
          </MainMenu.Item>
          {slides.length > 0 && <MainMenu.Item icon={<IconPresentation size={16} />} onSelect={startPresentation}>Present</MainMenu.Item>}
          <MainMenu.DefaultItems.CommandPalette className="highlighted" />
          <MainMenu.DefaultItems.SearchMenu />
          <MainMenu.DefaultItems.Help />
          <MainMenu.DefaultItems.ClearCanvas />
          <MainMenu.Separator />
          <MainMenu.DefaultItems.Preferences />
          {settingsMenu}
          <MainMenu.DefaultItems.ToggleTheme allowSystemTheme theme={themePreference} />
          <MainMenu.DefaultItems.ChangeCanvasBackground />
        </MainMenu>
        <CommandPalette customCommandPaletteItems={[
          { label: "Insert code block", category: "Exgalidraw", shortcut: "Alt+C", keywords: ["code", "snippet", "notebook"],
            perform: () => insertCode() },
          { label: "New board", category: "Exgalidraw", keywords: ["canvas", "create"], perform: newBoard },
          { label: "Browse boards", category: "Exgalidraw", keywords: ["gallery", "switch", "open"], perform: openBoards },
          { label: "Rename board", category: "Exgalidraw", keywords: ["title", "name"],
            perform: renameBoard },
          { label: "Export board", category: "Exgalidraw", shortcut: "Ctrl+Shift+E", icon: <IconUpload size={16} />,
            keywords: ["png", "svg", "pdf", "excalidraw", "download", "save", "image"], perform: exportBoard },
          { label: "Open file", category: "Exgalidraw", shortcut: "Ctrl+O", keywords: ["import"], perform: openFile },
        ]} />
        <WelcomeScreen>
          <WelcomeScreen.Hints.MenuHint>Boards, export, settings and more</WelcomeScreen.Hints.MenuHint>
          <WelcomeScreen.Hints.ToolbarHint />
          <WelcomeScreen.Hints.HelpHint />
          <WelcomeScreen.Center>
            <WelcomeScreen.Center.Logo><BrandLogo /></WelcomeScreen.Center.Logo>
            <WelcomeScreen.Center.Heading>Diagrams, notes and code. Stored only in this browser.</WelcomeScreen.Center.Heading>
            <WelcomeScreen.Center.Menu>
              <WelcomeScreen.Center.MenuItem icon={<IconCode size={16} />} shortcut="Alt+C"
                onSelect={() => insertCode()}>Insert code block</WelcomeScreen.Center.MenuItem>
              <WelcomeScreen.Center.MenuItem icon={<IconLayoutGrid size={16} />}
                onSelect={() => api?.toggleSidebar({ name: BOARDS_SIDEBAR, force: true })}>Browse boards</WelcomeScreen.Center.MenuItem>
              <WelcomeScreen.Center.MenuItem icon={<IconPlus size={16} />} onSelect={newBoard}>New board</WelcomeScreen.Center.MenuItem>
              <WelcomeScreen.Center.MenuItem icon={<IconFolderOpen size={16} />}
                shortcut="Ctrl+O" onSelect={openFile}>Open file</WelcomeScreen.Center.MenuItem>
              <WelcomeScreen.Center.MenuItemHelp />
            </WelcomeScreen.Center.Menu>
          </WelcomeScreen.Center>
        </WelcomeScreen>
        <Sidebar name={BOARDS_SIDEBAR} docked={boardsDocked} onDock={setBoardsDocked} className="boards-sidebar"
          onStateChange={(state) => onBoardsToggle(state?.name === BOARDS_SIDEBAR)}>
          <Sidebar.Header><span className="boards-sidebar-title">Boards</span></Sidebar.Header>
          {boardsPanel}
        </Sidebar>
        <Footer>{(slides.length > 0 || presentationMode) && <SlideNavigation excalidrawAPI={api}>
          {presentationMode && <PresenterTools api={api} host={host} />}
        </SlideNavigation>}</Footer>
      </Excalidraw>
      {strokeSlot && createPortal(<StrokeWidth key={selection.ids} value={selection.width}
        commit={(width) => {
          if (!api) return;
          strokeWidth.current = width;
          try { localStorage.setItem(STROKE_KEY, String(width)); } catch { /* Preference only. */ }
          const ids = api.getAppState().selectedElementIds;
          if (!selection.ids) return setSelection((old) => ({ ...old, width }));
          api.updateScene({
            elements: api.getSceneElementsIncludingDeleted().map((element) =>
              !element.isDeleted && ids[element.id] && strokeElement(element) && !element.locked && element.strokeWidth !== width
                ? { ...element, strokeWidth: width, version: element.version + 1,
                    versionNonce: crypto.getRandomValues(new Uint32Array(1))[0] >>> 1, updated: Date.now() }
                : element),
            captureUpdate: CaptureUpdateAction.IMMEDIATELY,
          });
        }} />, strokeSlot)}
      {selection.code && codeSlot && createPortal(
        <CodeProperties code={getCode(selection.code)!} change={(code) => {
          try {
            const next = updateCode(selection.code!, code);
            if (next && editing?.element.id === selection.code!.id) edit({ element: next });
          } catch (error) { toast.error(error instanceof Error ? error.message : "Could not update the code settings."); }
        }} />, codeSlot)}
      {toolSlot && createPortal(<button type="button" className="ToolIcon ToolIcon_type_button ToolIcon_size_medium workspace-code-tool-button"
        title="Code block — Alt+C" aria-label="Code block" data-testid="toolbar-code"
        onClick={() => insertCode()}>
        <div className="ToolIcon__icon" aria-hidden><IconCode size={20} stroke={1.5} /></div>
      </button>, toolSlot)}
    </div>
    <SlideNotesEditor api={api} />
    <SlideNavbar excalidrawAPI={api} close={() => setShowSlides(false)} onReorder={(ids) => {
      if (!api) return;
      const order = new Map(ids.map((id, index) => [id, index]));
      api.updateScene({
        elements: api.getSceneElementsIncludingDeleted().map((element) => {
          const index = order.get(element.id);
          return index === undefined || index === element.customData?.[orderAttributeLabel]
            ? element
            : {
                ...element,
                customData: { ...element.customData, [orderAttributeLabel]: index },
                version: element.version + 1,
                versionNonce: crypto.getRandomValues(new Uint32Array(1))[0] >>> 1,
                updated: Date.now(),
              };
        }),
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
    }} />
    <SaveIndicator save={save} recover={recover} />
    {menu && menuSlot && createPortal(<>
      {menu.kind === "canvas" && menuItem("Insert code block", () => insertCode(menu.point), "Alt+C")}
      {menu.kind === "text" && menuElement && <>
        {menuItem(changeMode(menuElement) ? "Disable changes" : "Enable changes",
          () => setChangeMode(menuElement, !changeMode(menuElement)))}
        {pending && menuItem("Accept all changes", () => reviewChanges(menuElement, acceptAll))}
        {pending && menuItem("Reject all changes", () => reviewChanges(menuElement, rejectAll))}
        {menuItem("Convert to code block", () => {
          // The code block starts from the final text; tracked history has no meaning there.
          const next = updateCode({ ...menuElement, customData: withoutChanges(menuElement.customData) }, {
            source: menuElement.type === "text" ? menuElement.originalText ?? menuElement.text : "",
            language: defaultLanguage(), theme: "auto", lineNumbers: true,
          });
          if (next) edit({ element: next });
        })}
      </>}
      {menuCode && menuElement && <>
        {menuItem("Edit code", () => edit({ element: menuElement }), "Enter")}
        {menuItem("Copy code", () => {
          void navigator.clipboard.writeText(menuCode.source)
            .then(() => toast.success("Code copied to the clipboard."))
            .catch(() => toast.error("The browser blocked clipboard access."));
        })}
        {menuItem("Code settings", () => {
          const compact = area.current?.querySelector('.compact-action-button[title="Actions"]');
          if (compact) api?.updateScene({ appState: { openPopup: "compactOtherProperties" } });
          requestAnimationFrame(() => area.current?.querySelector<HTMLElement>(".code-properties select")?.focus());
        })}
        {menuItem("Convert to text", () => { updateElement(toPlainText(menuElement, menuCode.source)); })}
      </>}
      <hr className="context-menu-item-separator" />
    </>, menuSlot)}
    {api && selection.code && !selection.code.locked && !presentationMode && !editing && !preview &&
      <ScrollingCodeSelection api={api} element={selection.code} />}
    {preview && <CodePreview code={preview.code} font={codeFont} style={preview.preview}
      scale={preview.scale} dark={theme === "dark"} />}
    {editing && api && <CodeEditor key={editing.element.id} api={api} element={editing.element}
      font={codeFont} canvasTheme={theme} close={() => edit(null)} initial={getCode(editing.element)!}
      discard={() => removeElement(editing.element.id)}
      draftRef={draft}
      save={(code) => {
        const current = api.getSceneElements().find((item) => item.id === editing.element.id);
        updateCode(current ?? editing.element, code);
      }} />}
    {changing && api && <ChangeEditor key={changing.element.id} api={api} element={changing.element}
      draftRef={draft} initial={changing.state} canvasTheme={theme} close={closeChanges}
      commit={(state) => commitChanges(changing.element, state)} />}
  </div>;
}
