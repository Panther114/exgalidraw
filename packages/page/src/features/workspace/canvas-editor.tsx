import { useCallback, useEffect, useEffectEvent, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode, type Ref } from "react";
import { createPortal } from "react-dom";
import {
  CaptureUpdateAction, Excalidraw, Footer, MainMenu, restoreElements,
  viewportCoordsToSceneCoords, WelcomeScreen,
} from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState, BinaryFiles, ExcalidrawImperativeAPI, LibraryItems } from "@excalidraw/excalidraw/types";
import { useSetAtom } from "jotai";
import { toast } from "sonner";
import { IconFolderOpen, IconPresentation, IconPresentationOff } from "@tabler/icons-react";
import SlideNavbar from "../editor/components/slide-navbar";
import SlideNavigation from "../editor/components/slide-navigation";
import { useSlide } from "../editor/hooks/use-slide";
import { useUpdateSlides } from "../editor/hooks/use-update-slides";
import { showSlideQuickNavAtom, slideIdOrderListRef } from "../editor/store/presentation";
import { orderAttributeLabel } from "../editor/type";
import { KeyForLibraryItems, getLocalStorage, setLocalStorage } from "../editor/utils/local";
import type { Drawing } from "../editor/utils/indexdb";
import { getCode, renderCode, toPlainText, type CodeBlock } from "./code-block";
import { CodeEditor, CodeProperties } from "./code-editor";
import { useCanvasSave } from "./use-canvas-save";
import { canvasContent } from "./workspace-files";

export interface CanvasHandle {
  flush: () => Promise<boolean>;
  api: () => ExcalidrawImperativeAPI | null;
  snapshot: () => ReturnType<typeof canvasContent> | undefined;
}

function strokeElement(element: ExcalidrawElement) {
  return element.type === "rectangle" || element.type === "diamond" || element.type === "ellipse" ||
    element.type === "line" || element.type === "arrow" || element.type === "freedraw";
}

function StrokeWidth({ value, commit }: { value: number | null; commit: (width: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const submit = (raw: string) => {
    const width = Number(raw);
    if (raw.trim() && Number.isFinite(width)) commit(Math.min(32, Math.max(.25, width)));
    setDraft(null);
  };
  return <div className="stroke-width">
    <div>
      <input aria-label="Stroke width slider" type="range" min=".25" max="32" step=".25"
        value={draft ?? value ?? 2}
        onChange={(event) => setDraft(event.target.value)}
        onPointerUp={(event) => submit(event.currentTarget.value)}
        onKeyUp={(event) => { if (draft !== null) submit(event.currentTarget.value); }}
        onBlur={() => { if (draft !== null) submit(draft); }} />
      <input id="stroke-width-number" aria-label="Stroke width in pixels" type="number" min=".25" max="32"
        step="any" placeholder="Mixed" value={draft ?? value ?? ""}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => { if (draft !== null) submit(draft); }}
        onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }} />
    </div>
  </div>;
}

export function CanvasEditor({
  drawing, theme, changeTheme, codeFont, handle, recover, openFile, onSaved, workspaceMenu,
}: {
  drawing: Drawing;
  theme: AppState["theme"];
  changeTheme: (theme: AppState["theme"] | "system") => void;
  codeFont: string;
  handle: Ref<CanvasHandle>;
  recover: (copy: boolean, content?: ReturnType<typeof canvasContent>) => void;
  openFile: () => void;
  onSaved: (drawing: Drawing) => void;
  workspaceMenu: ReactNode;
}) {
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const [menuElement, setMenuElement] = useState<ExcalidrawElement | null>(null);
  const [menuSlot, setMenuSlot] = useState<HTMLLIElement | null>(null);
  const [editing, edit] = useState<{ element: ExcalidrawElement } | null>(null);
  const [strokeField, setStrokeField] = useState<HTMLElement | null>(null);
  const [stylesPanel, setStylesPanel] = useState<HTMLElement | null>(null);
  const [selection, setSelection] = useState<{ ids: string; width: number | null; stroke: boolean; code?: ExcalidrawElement }>({
    ids: "", width: null, stroke: false,
  });
  const save = useCanvasSave(drawing, onSaved);
  const updateSlides = useUpdateSlides();
  const { slides, presentationMode, handleTogglePresentation } = useSlide(api);
  const setShowSlides = useSetAtom(showSlideQuickNavAtom);
  const area = useRef<HTMLDivElement>(null);
  const frames = useRef("");
  const interacted = useRef(false);
  useLayoutEffect(() => {
    const host = area.current;
    if (!host) return;
    const findProperties = () => {
      setStrokeField(selection.stroke
        ? host.querySelector('[data-testid="strokeWidth-thin"]')?.closest("fieldset") ?? null
        : null);
      setStylesPanel(selection.code
        ? host.querySelector<HTMLElement>('.properties-content .selected-shape-actions') ??
          host.querySelector<HTMLElement>('[data-viewport-ui-name="stylesPanel"]:not(.compact-shape-actions-island)')
        : null);
    };
    const observer = new MutationObserver(findProperties);
    observer.observe(host, { childList: true, subtree: true });
    findProperties();
    return () => observer.disconnect();
  }, [selection.stroke, selection.code?.id]);
  useLayoutEffect(() => {
    if (!menuElement || !area.current) return;
    const host = area.current;
    let slot: HTMLLIElement | null = null;
    const findMenu = () => {
      const list = host.querySelector("ul.context-menu");
      if (list && list === slot?.parentElement) return;
      slot?.remove();
      slot = list ? document.createElement("li") : null;
      if (slot) {
        slot.className = "workspace-code-menu-item";
        list!.prepend(slot);
      }
      setMenuSlot(slot);
    };
    const observer = new MutationObserver(findMenu);
    observer.observe(host, { childList: true, subtree: true });
    findMenu();
    return () => {
      observer.disconnect();
      slot?.remove();
    };
  }, [menuElement]);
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
      appState,
      files: JSON.parse(drawing.files),
      libraryItems: getLocalStorage<LibraryItems>(KeyForLibraryItems, []),
      scrollToContent: appState.scrollX === undefined,
    };
  }, [drawing]);

  useImperativeHandle(handle, () => ({
    flush: save.flush,
    api: () => api,
    snapshot: () => {
      const snapshot = save.pending();
      if (snapshot) return canvasContent(...snapshot);
      return api ? canvasContent(api.getSceneElements(), api.getAppState(), api.getFiles()) : undefined;
    },
  }), [api, save]);

  const onChange = useCallback((elements: readonly ExcalidrawElement[], state: AppState, files: BinaryFiles) => {
    if (!state.isLoading) {
      if (interacted.current) save.queue(elements, state, files);
      else save.prime(elements, state, files);
    }
    const live = elements.filter((element) => !element.isDeleted);
    const selected = live.filter((element) => state.selectedElementIds[element.id]);
    const strokes = selected.filter(strokeElement);
    const width = strokes.length && strokes.every((element) => element.strokeWidth === strokes[0].strokeWidth)
      ? strokes[0].strokeWidth : null;
    const ids = selected.map((element) => element.id).join(" ");
    const code = selected.length === 1 && getCode(selected[0]) ? selected[0] : undefined;
    setSelection((old) => old.ids === ids && old.width === width &&
        old.code?.id === code?.id && old.code?.versionNonce === code?.versionNonce
      ? old : { ids, width, code, stroke: strokes.length > 0 });
    const frameKey = live.filter((element) => element.type === "frame" || element.frameId)
      .map((element) => `${element.id}:${element.versionNonce}`).join(",");
    if (frameKey !== frames.current) {
      frames.current = frameKey;
      updateSlides(live, files);
    }
  }, [save.queue, save.prime, updateSlides]);

  const updateElement = (element: ExcalidrawElement) => {
    if (!api) return;
    const elements = api.getSceneElementsIncludingDeleted();
    const previous = elements.find((old) => old.id === element.id && !old.isDeleted);
    if (!previous) throw new Error("The canvas element is no longer available.");
    const changeType = previous.type !== element.type;
    const id = changeType ? crypto.randomUUID() : element.id;
    const next = { ...element, id, link: previous.link, opacity: previous.opacity, boundElements: previous.boundElements };
    api.updateScene({
      elements: elements.flatMap((old): ExcalidrawElement[] => {
        if (old.id === previous.id) {
          return changeType ? [{ ...old, isDeleted: true, index: null, version: old.version + 1 }, next] : [next];
        }
        if (changeType && old.type === "arrow" &&
            (old.startBinding?.elementId === previous.id || old.endBinding?.elementId === previous.id)) {
          return [{
            ...old,
            startBinding: old.startBinding?.elementId === previous.id ? { ...old.startBinding, elementId: id } : old.startBinding,
            endBinding: old.endBinding?.elementId === previous.id ? { ...old.endBinding, elementId: id } : old.endBinding,
            version: old.version + 1,
          }];
        }
        return [old];
      }),
      appState: { selectedElementIds: { [id]: true }, selectedGroupIds: {} },
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    return next;
  };

  const updateCode = (element: ExcalidrawElement, code: CodeBlock) => {
    if (!api) return;
    const { image, file } = renderCode(element, code, codeFont);
    api.addFiles([file]);
    return updateElement(image as ExcalidrawElement);
  };

  const hit = (event: MouseEvent) => {
    if (!api || presentationMode || !(event.target instanceof HTMLCanvasElement)) return;
    const point = viewportCoordsToSceneCoords({ clientX: event.clientX, clientY: event.clientY }, api.getAppState());
    return api.getSceneElements().findLast((element) => {
      const centerX = element.x + element.width / 2;
      const centerY = element.y + element.height / 2;
      const dx = point.x - centerX;
      const dy = point.y - centerY;
      const x = dx * Math.cos(element.angle) + dy * Math.sin(element.angle);
      const y = -dx * Math.sin(element.angle) + dy * Math.cos(element.angle);
      return element.type !== "frame" && Math.abs(x) <= element.width / 2 && Math.abs(y) <= element.height / 2;
    });
  };

  const startPresentation = () => {
    if (!presentationMode) void area.current?.requestFullscreen?.().catch(() => {});
    else if (document.fullscreenElement === area.current) void document.exitFullscreen();
    handleTogglePresentation();
  };
  const closePresentation = useEffectEvent(() => {
    if (!document.fullscreenElement) handleTogglePresentation();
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

  return <div className="canvas-host" ref={area} data-code-selected={!!selection.code}
    onWheelCapture={() => { interacted.current = true; }}
    onDropCapture={() => { interacted.current = true; }}
    onPasteCapture={() => { interacted.current = true; }}
    onKeyDownCapture={(event) => {
    interacted.current = true;
    if (event.key !== "Enter" || !selection.code ||
        (event.target instanceof Element && event.target.closest("button, input, textarea, dialog, [contenteditable]"))) return;
    const element = selection.code;
    if (element) {
      event.preventDefault();
      event.stopPropagation();
      edit({ element });
    }
  }} onPointerDownCapture={(event) => {
    interacted.current = true;
    if (!(event.target instanceof Element) || !event.target.closest(".context-menu")) setMenuElement(null);
  }}
    onContextMenuCapture={(event) => {
      const element = hit(event);
      setMenuElement(element && !element.locked &&
        ((element.type === "text" && !element.containerId) || getCode(element)) ? element : null);
    }}
    onDoubleClickCapture={(event) => {
      const element = hit(event);
      if (element && !element.locked && getCode(element)) {
        event.preventDefault();
        event.stopPropagation();
        edit({ element });
      }
    }}>
    <div className="canvas-body">
      <Excalidraw initialData={initialData} onExcalidrawAPI={setApi} onChange={onChange}
        aiEnabled={false} langCode="en" theme={theme} onThemeChange={changeTheme}
        showDeprecatedFonts={false} isCollaborating={false} detectScroll
        UIOptions={{ canvasActions: { loadScene: false, saveToActiveFile: false, export: false } }}
        onLibraryChange={(items) => {
          try { setLocalStorage(KeyForLibraryItems, items); }
          catch { window.dispatchEvent(new Event("exgalidraw-library-error")); }
        }}
        renderTopRightUI={() => <div className="workspace-canvas-tools">
          {presentationMode && <button onClick={startPresentation}>
            <IconPresentationOff size={16} /> Exit presentation
          </button>}
        </div>}
      >
        <MainMenu>
          {workspaceMenu}
          {slides.length > 0 && <MainMenu.Item icon={<IconPresentation size={16} />} onSelect={startPresentation}>Present</MainMenu.Item>}
          <MainMenu.Separator />
          <MainMenu.Item icon={<IconFolderOpen size={16} />} onSelect={openFile} shortcut="Ctrl+O">Open</MainMenu.Item>
          <MainMenu.DefaultItems.SearchMenu />
          <MainMenu.DefaultItems.Help />
          <MainMenu.DefaultItems.ClearCanvas />
          <MainMenu.Separator />
          <MainMenu.DefaultItems.ToggleTheme allowSystemTheme={false} />
          <MainMenu.DefaultItems.ChangeCanvasBackground />
        </MainMenu>
        <WelcomeScreen>
          <WelcomeScreen.Center>
            <WelcomeScreen.Center.Logo />
            <WelcomeScreen.Center.Heading>Diagrams. Made. Simple.</WelcomeScreen.Center.Heading>
            <WelcomeScreen.Center.Menu>
              <WelcomeScreen.Center.MenuItem icon={<IconFolderOpen size={16} />}
                shortcut="Ctrl+O" onSelect={openFile}>Open</WelcomeScreen.Center.MenuItem>
              <WelcomeScreen.Center.MenuItemHelp />
            </WelcomeScreen.Center.Menu>
          </WelcomeScreen.Center>
        </WelcomeScreen>
        <Footer><SlideNavigation excalidrawAPI={api} /></Footer>
      </Excalidraw>
      {selection.stroke && !presentationMode && strokeField?.isConnected && createPortal(<StrokeWidth key={selection.ids} value={selection.width}
        commit={(width) => {
          if (!api) return;
          const ids = api.getAppState().selectedElementIds;
          api.updateScene({
            elements: api.getSceneElementsIncludingDeleted().map((element) =>
              !element.isDeleted && ids[element.id] && strokeElement(element) && !element.locked && element.strokeWidth !== width
                ? { ...element, strokeWidth: width, version: element.version + 1,
                    versionNonce: crypto.getRandomValues(new Uint32Array(1))[0] >>> 1, updated: Date.now() }
                : element),
            captureUpdate: CaptureUpdateAction.IMMEDIATELY,
          });
        }} />, strokeField)}
      {selection.code && stylesPanel?.isConnected && !presentationMode && createPortal(
        <CodeProperties code={getCode(selection.code)!} change={(code) => {
          try {
            const next = updateCode(selection.code!, code);
            if (next && editing?.element.id === selection.code!.id) edit({ element: next });
          } catch (error) { toast.error(error instanceof Error ? error.message : "Could not update the code settings."); }
        }} />, stylesPanel)}
    </div>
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
    <div className={save.status === "Saved" || save.status === "Saving…" ? "sr-only" : "canvas-save"} role="status">
      {save.status}
      {save.status === "Save failed" && <>
        <button onClick={() => void save.flush()}>Retry</button>
        <button onClick={() => recover(true, save.pending() && canvasContent(...save.pending()!))}>Save a copy</button>
      </>}
      {save.status === "Newer version exists" && <>
        <button onClick={() => recover(true, save.pending() && canvasContent(...save.pending()!))}>Save a copy</button>
        <button onClick={() => recover(false)}>Reload newer version</button>
      </>}
    </div>
    {menuElement && menuSlot?.isConnected && createPortal(
      <>
        <button className="context-menu-item" role="menuitem" onClick={() => {
          api?.updateScene({ appState: { contextMenu: null } });
          try {
            const next = getCode(menuElement) ? menuElement : updateCode(menuElement, {
              source: menuElement.type === "text" ? menuElement.originalText ?? menuElement.text : "",
              language: "python", theme, lineNumbers: true,
            });
            if (next) edit({ element: next });
          } catch (error) { toast.error(error instanceof Error ? error.message : "Could not convert the text."); }
          setMenuElement(null);
        }}><span className="context-menu-item__label">
          {getCode(menuElement) ? "Edit code block" : "Convert to code block"}
        </span></button>
        {getCode(menuElement) && <button className="context-menu-item" role="menuitem" onClick={() => {
          const compact = area.current?.querySelector('.compact-action-button[title="Actions"]');
          api?.updateScene({ appState: { contextMenu: null, openPopup: compact ? "compactOtherProperties" : null } });
          requestAnimationFrame(() => area.current?.querySelector<HTMLElement>(".code-properties select")?.focus());
          setMenuElement(null);
        }}><span className="context-menu-item__label">Code settings</span></button>}
        {getCode(menuElement) && <button className="context-menu-item" role="menuitem" onClick={() => {
          api?.updateScene({ appState: { contextMenu: null } });
          updateElement(toPlainText(menuElement, getCode(menuElement)!.source));
          setMenuElement(null);
        }}><span className="context-menu-item__label">Convert back to text</span></button>}
      </>, menuSlot)}
    {editing && api && <CodeEditor key={editing.element.id} api={api} element={editing.element}
      font={codeFont} close={() => edit(null)} initial={getCode(editing.element)!}
      save={(code) => { updateCode(editing.element, code); }} />}
  </div>;
}
