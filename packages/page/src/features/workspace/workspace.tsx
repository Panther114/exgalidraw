import "../../workspace-base.css";
import "@excalidraw/excalidraw/index.css";
import "./workspace.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { Provider } from "jotai";
import { toast } from "sonner";
import { clearFontSlot, getFontConfig, updateFontSlot, type FontConfig } from "excali-shared";
import { MainMenu, loadLibraryFromBlob, mergeLibraryItems } from "@excalidraw/excalidraw";
import type { LibraryItems } from "@excalidraw/excalidraw/types";
import { IconCopy, IconLayoutGrid, IconPencil, IconPlus, IconSettings, IconUpload } from "@tabler/icons-react";
import { BOARDS_SIDEBAR, CanvasEditor, type CanvasHandle } from "./canvas-editor";
import { BoardsPanel } from "./boards-panel";
import { CODE_FONT_STACK } from "./code-block";
import { WorkspaceDialog } from "./dialog";
import { useWorkspaceTheme } from "./use-workspace-theme";
import {
  type Collection, type Drawing, type DrawingMetadata, createCollection, deleteCollection, deleteDrawing,
  getCanvas, getCollections, getDrawings, renameDrawing, saveDrawing, setThumbnail, updateCollection, updateDrawing,
  workspaceChanges,
} from "../editor/utils/indexdb";
import {
  canvasThumbnail, exportBackup, exportCanvas, importBackup, importCanvasFile, newCanvas,
} from "./workspace-files";
import { getLocalStorage, KeyForLibraryItems, setLocalStorage } from "../editor/utils/local";

const TABS_KEY = "exgalidraw-tabs-v1";
const DOCKED_KEY = "exgalidraw-boards-docked";
const EMPTY_FONTS: FontConfig = { handwriting: null, normal: null, code: null };
const FONT_SLOTS = { handwriting: "Handwriting", normal: "Regular", code: "Code" } as const;

function savedTabs() {
  try {
    const saved = JSON.parse(localStorage.getItem(TABS_KEY) ?? "null");
    if (saved && Array.isArray(saved.tabs)) return saved as { tabs: string[]; active: string };
  } catch { /* The gallery can restore a fresh tab list. */ }
  return { tabs: [], active: "" };
}

function describeError(error: unknown) {
  return error instanceof Error ? error.message : "The workspace operation failed.";
}

function uniqueName(base: string, boards: DrawingMetadata[]) {
  const names = new Set(boards.map((board) => board.name));
  let name = base;
  for (let index = 2; names.has(name); index++) name = `${base} ${index}`;
  return name;
}

function Settings({ close, flush }: { close: () => void; flush: () => Promise<boolean> }) {
  const [fonts, setFonts] = useState<FontConfig>(EMPTY_FONTS);
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  useEffect(() => { void getFontConfig().then((value) => setFonts(value ?? EMPTY_FONTS)); }, []);
  return <WorkspaceDialog title="Custom fonts" close={close}>
    <div className="workspace-form">
      <p>Upload a TTF, WOFF or WOFF2 font to replace the corresponding font on this device.
        A custom code font renders code blocks as high-resolution images instead of vector graphics.</p>
      {(Object.keys(FONT_SLOTS) as (keyof FontConfig)[]).map((slot) => <div className="font-row" key={slot}>
        <div><strong>{FONT_SLOTS[slot]}</strong><small>
          {fonts[slot]?.type === "custom" ? fonts[slot].family : "Built-in font"}
        </small></div>
        <label className="workspace-button workspace-file-button">Upload<span className="sr-only"> {FONT_SLOTS[slot]} font</span>
          <input type="file" accept=".ttf,.woff,.woff2" disabled={busy} onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            setBusy(true);
            try {
              if (!/\.(ttf|woff2?)$/i.test(file.name) || file.size > 15 * 1024 * 1024) {
                throw new Error("Choose a TTF, WOFF, or WOFF2 file under 15 MB.");
              }
              const buffer = await file.arrayBuffer();
              await new FontFace("Exgalidraw font validation", buffer).load();
              const source = { type: "custom" as const, family: file.name, data: new Uint8Array(buffer) };
              await updateFontSlot(slot, source);
              setFonts((current) => ({ ...current, [slot]: source }));
              setChanged(true);
            } catch (error) { toast.error(describeError(error)); }
            finally { setBusy(false); }
          }} />
        </label>
        {fonts[slot] && <button type="button" className="workspace-button" disabled={busy} onClick={async () => {
          try {
            await clearFontSlot(slot);
            setFonts((current) => ({ ...current, [slot]: null }));
            setChanged(true);
          } catch (error) { toast.error(describeError(error)); }
        }}>Remove</button>}
      </div>)}
      {changed && <div className="workspace-dialog-actions">
        <button type="button" className="workspace-button workspace-primary" onClick={async () => {
          if (await flush()) location.reload();
          else toast.error("Resolve the pending canvas save before reloading.");
        }}>Reload to apply fonts</button>
      </div>}
    </div>
  </WorkspaceDialog>;
}

type Confirm = { title: string; message: string; action: string; run: () => Promise<void> };

export default function Workspace({ codeFont = CODE_FONT_STACK }: { codeFont?: string }) {
  const [boards, setBoards] = useState<DrawingMetadata[]>([]);
  const [collections, setCollections] = useState<Collection[]>([]);
  const [tabs, setTabs] = useState<string[]>([]);
  const [active, setActive] = useState<Drawing>();
  const [instance, setInstance] = useState(0);
  const boardsOpen = useRef(false);
  const [docked, setDocked] = useState(() => localStorage.getItem(DOCKED_KEY) === "true");
  const [settings, showSettings] = useState(false);
  const [search, setSearch] = useState("");
  const [collectionId, selectCollection] = useState("");
  const [confirm, setConfirm] = useState<Confirm>();
  const [failure, setFailure] = useState<string>();
  const [reload, retryLoad] = useState(0);
  const canvas = useRef<CanvasHandle>(null);
  const busy = useRef(false);
  const importInput = useRef<HTMLInputElement>(null);
  const { theme, preference, change: changeTheme } = useWorkspaceTheme();
  const onCanvasSaved = useCallback((drawing: Drawing) => {
    setBoards((current) => current.map((board) => board.id === drawing.id
      ? { ...board, updatedAt: drawing.updatedAt, searchText: drawing.searchText }
      : board));
  }, []);

  const refresh = useCallback(async () => {
    const [drawings, groups] = await Promise.all([getDrawings(), getCollections()]);
    setBoards(drawings);
    setCollections(groups);
    return drawings;
  }, []);

  useEffect(() => {
    let cancelled = false;
    const boot = async () => {
      const drawings = await refresh();
      if (cancelled) return;
      const saved = savedTabs();
      const existing = [...new Set(saved.tabs)].filter((id) => drawings.some((board) => board.id === id));
      const id = existing.includes(saved.active) ? saved.active : existing[0] ?? drawings[0]?.id;
      let drawing = id ? await getCanvas(id) : undefined;
      if (!drawing) {
        drawing = newCanvas();
        await saveDrawing(drawing);
        await refresh();
      }
      if (!cancelled) {
        setActive(drawing);
        setTabs(existing.includes(drawing.id) ? existing : [...existing, drawing.id]);
        setFailure(undefined);
      }
    };
    void boot().catch((error) => { if (!cancelled) setFailure(describeError(error)); });
    const libraryError = () => toast.error("The browser could not save the library. Export a library file to keep a copy.");
    window.addEventListener("exgalidraw-library-error", libraryError);
    return () => {
      cancelled = true;
      window.removeEventListener("exgalidraw-library-error", libraryError);
    };
  }, [refresh, reload]);

  useEffect(() => {
    if (!active) return;
    try { localStorage.setItem(TABS_KEY, JSON.stringify({ tabs, active: active.id })); }
    catch { /* Canvas documents are stored separately in IndexedDB. */ }
  }, [tabs, active]);

  const activeName = boards.find((board) => board.id === active?.id)?.name ?? active?.name ?? "Untitled canvas";
  useEffect(() => {
    if (!active) return;
    let generation = 0;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      const request = ++generation;
      clearTimeout(timer);
      timer = setTimeout(() => void reconcile(request).catch((error) => toast.error(describeError(error))), 100);
    };
    const reconcile = async (request: number) => {
      const [drawings, groups, stored] = await Promise.all([getDrawings(), getCollections(), getCanvas(active.id)]);
      if (request !== generation) return;
      setBoards(drawings);
      setCollections(groups);
      selectCollection((id) => groups.some((group) => group.id === id) ? id : "");
      // Never unmount a pending edit. Conflicting writes use the existing recovery UI.
      const apply = () => {
        if (request !== generation) return;
        const current = canvas.current;
        if (!current || (stored && (stored.revision ?? 0) <= current.revision())) return;
        if (busy.current || current.busy() || document.querySelector(
          ".exgalidraw-workspace :active, .canvas-host input:focus, .canvas-host [role=menu], dialog[open]",
        )) {
          timer = setTimeout(apply, 500);
          return;
        }
        if (!stored) {
          // The deleting window creates a replacement when the last board goes away.
          if (drawings.length) retryLoad((value) => value + 1);
          return;
        }
        const view = current.api()?.getAppState();
        const state = JSON.parse(stored.appState);
        if (view) Object.assign(state, { zoom: view.zoom, scrollX: view.scrollX, scrollY: view.scrollY });
        setActive({ ...stored, appState: JSON.stringify(state) });
        setInstance((value) => value + 1);
      };
      apply();
    };
    workspaceChanges?.addEventListener("message", schedule);
    window.addEventListener("pageshow", schedule);
    return () => {
      generation++;
      clearTimeout(timer);
      workspaceChanges?.removeEventListener("message", schedule);
      window.removeEventListener("pageshow", schedule);
    };
  }, [active]);
  useEffect(() => { document.title = `${activeName} · Exgalidraw`; }, [activeName]);

  const flush = useCallback(async () => (await canvas.current?.flush()) ?? true, []);
  const run = useCallback(async (work: () => Promise<void>) => {
    if (busy.current) return;
    busy.current = true;
    try { await work(); }
    catch (error) { toast.error(describeError(error)); }
    finally { busy.current = false; }
  }, []);

  /** Stores a preview of the open board for the board list. Failures only cost the preview. */
  const captureThumbnail = useCallback(async () => {
    const api = canvas.current?.api();
    const id = active?.id;
    if (!api || !id) return;
    try {
      const thumbnail = await canvasThumbnail(api);
      if (thumbnail === undefined) return;
      await setThumbnail(id, thumbnail);
      setBoards((current) => current.map((board) => board.id === id ? { ...board, thumbnail } : board));
    } catch { /* The board list falls back to an initial. */ }
  }, [active?.id]);

  const switchTo = useCallback(async (board: Drawing) => {
    await captureThumbnail();
    setActive(board);
    setTabs((current) => current.includes(board.id) ? current : [...current, board.id]);
  }, [captureThumbnail]);

  const openBoard = useCallback((id: string) => void run(async () => {
    if (id === active?.id || !(await flush())) return;
    const board = await getCanvas(id);
    if (!board) throw new Error("This board is no longer available.");
    await switchTo(board);
  }), [active?.id, flush, run, switchTo]);

  const addBoard = () => void run(async () => {
    if (!(await flush())) return;
    const drawing = newCanvas(uniqueName("Untitled canvas", boards));
    if (collectionId) drawing.collectionIds = [collectionId];
    await saveDrawing(drawing);
    await refresh();
    await switchTo(drawing);
  });

  const renameBoard = (id: string, name: string) => void run(async () => {
    await renameDrawing(id, name);
    if (active?.id === id) setActive((current) => current && { ...current, name });
    await refresh();
  });

  const duplicateBoard = (id: string) => void run(async () => {
    if (!(await flush())) return;
    const source = await getCanvas(id);
    if (!source) throw new Error("This board is no longer available.");
    const copy = {
      ...newCanvas(uniqueName(`${source.name} copy`, boards), {
        elements: source.elements, appState: source.appState, files: source.files, searchText: source.searchText ?? "",
      }),
      thumbnail: source.thumbnail, collectionIds: [...source.collectionIds],
    };
    await saveDrawing(copy);
    await refresh();
    toast.success(`Created “${copy.name}”.`);
  });

  const removeBoard = (board: DrawingMetadata) => setConfirm({
    title: "Delete board",
    message: `“${board.name}” will be permanently deleted from this browser. This cannot be undone. Export a workspace backup first to keep a copy.`,
    action: "Delete",
    run: async () => {
      await deleteDrawing(board.id);
      const remaining = await refresh();
      setTabs((current) => current.filter((id) => id !== board.id));
      if (active?.id === board.id) {
        let next = remaining[0] ? await getCanvas(remaining[0].id) : undefined;
        if (!next) {
          next = newCanvas();
          await saveDrawing(next);
          await refresh();
        }
        const replacement = next;
        setActive(replacement);
        setTabs((current) => current.includes(replacement.id) ? current : [...current, replacement.id]);
      }
    },
  });

  const toggleCollection = (board: DrawingMetadata, id: string, enabled: boolean) => void run(async () => {
    const current = await getCanvas(board.id);
    if (!current) return;
    const collectionIds = enabled ? [...new Set([...current.collectionIds, id])]
      : current.collectionIds.filter((value) => value !== id);
    await updateDrawing(board.id, { collectionIds });
    await refresh();
  });

  const removeCollection = (collection: Collection) => setConfirm({
    title: "Delete collection",
    message: `The collection “${collection.name}” will be removed. Its boards are kept.`,
    action: "Delete collection",
    run: async () => {
      for (const board of boards.filter((item) => item.collectionIds.includes(collection.id))) {
        const current = await getCanvas(board.id);
        if (current) {
          await updateDrawing(board.id, { collectionIds: current.collectionIds.filter((id) => id !== collection.id) });
        }
      }
      await deleteCollection(collection.id);
      if (collectionId === collection.id) selectCollection("");
      await refresh();
    },
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof Element && event.target.closest(".code-inline-editor")) return;
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "o") {
        event.preventDefault();
        event.stopPropagation();
        if (!document.querySelector("dialog[open]")) importInput.current?.click();
        return;
      }
      if (!active || !event.altKey || !(event.ctrlKey || event.metaKey) || tabs.length < 2) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      const offset = event.key === "ArrowRight" ? 1 : -1;
      openBoard(tabs[(tabs.indexOf(active.id) + offset + tabs.length) % tabs.length]);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [active, tabs, openBoard]);

  const recover = (copy: boolean, content?: ReturnType<CanvasHandle["snapshot"]>) => void run(async () => {
    if (!active) return;
    if (copy) {
      const duplicate = newCanvas(`${activeName} (recovered)`, content ?? canvas.current?.snapshot());
      await saveDrawing(duplicate);
      setTabs((current) => [...current, duplicate.id]);
      setActive(duplicate);
    } else {
      const newer = await getCanvas(active.id);
      if (!newer) throw new Error("This board was deleted. Save your pending edits as a copy.");
      setActive(newer);
      setInstance((value) => value + 1);
    }
    await refresh();
  });

  const openBoardsPanel = () => canvas.current?.api()?.toggleSidebar({ name: BOARDS_SIDEBAR, force: true });

  return <main className="exgalidraw-workspace">
    <div className="workspace-content">
      {active ? <Provider key={`${active.id}:${instance}`}>
        <CanvasEditor drawing={active} title={activeName} theme={theme} themePreference={preference} changeTheme={changeTheme} codeFont={codeFont}
          handle={canvas} recover={recover} openFile={() => importInput.current?.click()} onSaved={onCanvasSaved}
          rename={(name) => renameBoard(active.id, name)} newBoard={addBoard}
          boardsOpen={boardsOpen.current} boardsDocked={docked}
          setBoardsDocked={(value) => {
            setDocked(value);
            try { localStorage.setItem(DOCKED_KEY, String(value)); } catch { /* Preference only. */ }
          }}
          onBoardsToggle={(open) => {
            if (open && !boardsOpen.current) {
              void flush().then(refresh).then(() => captureThumbnail()).catch((error) => toast.error(describeError(error)));
            }
            boardsOpen.current = open;
          }}
          boardsPanel={<BoardsPanel boards={boards} collections={collections} activeId={active.id}
            search={search} setSearch={setSearch} collectionId={collectionId} selectCollection={selectCollection}
            refresh={() => void flush().then(refresh).catch((error) => toast.error(describeError(error)))}
            open={openBoard} create={addBoard} rename={renameBoard} duplicate={duplicateBoard} remove={removeBoard}
            toggleCollection={toggleCollection}
            createCollection={(name) => void run(async () => {
              const id = crypto.randomUUID();
              await createCollection({ id, name, createdAt: Date.now() });
              selectCollection(id);
              await refresh();
            })}
            renameCollection={(id, name) => void run(async () => { await updateCollection(id, { name }); await refresh(); })}
            removeCollection={removeCollection}
            importFiles={() => importInput.current?.click()} />}
          boardMenu={<>
            <MainMenu.Item icon={<IconPlus size={16} />} onSelect={() => addBoard()}>New board</MainMenu.Item>
            <MainMenu.Item icon={<IconLayoutGrid size={16} />} onSelect={openBoardsPanel}>Boards</MainMenu.Item>
            <MainMenu.Sub>
              <MainMenu.Sub.Trigger icon={<IconCopy size={16} />}>Switch board</MainMenu.Sub.Trigger>
              <MainMenu.Sub.Content className="workspace-board-switcher">
                {boards.map((board) => <MainMenu.Item key={board.id} selected={board.id === active.id}
                  data-active={board.id === active.id} onSelect={() => openBoard(board.id)}>{board.name}</MainMenu.Item>)}
              </MainMenu.Sub.Content>
            </MainMenu.Sub>
            <MainMenu.Item icon={<IconPencil size={16} />} onSelect={() => {
              requestAnimationFrame(() => document.querySelector<HTMLButtonElement>(".board-title-button")?.click());
            }}>Rename board</MainMenu.Item>
          </>}
          exportMenu={<MainMenu.Sub>
            <MainMenu.Sub.Trigger icon={<IconUpload size={16} />}>Export</MainMenu.Sub.Trigger>
            <MainMenu.Sub.Content>
              {([["excalidraw", "Excalidraw drawing"], ["png", "High-resolution PNG"],
                ["svg", "SVG image"], ["pdf", "Presentation PDF"]] as const).map(([format, label]) =>
                <MainMenu.Item key={format} onSelect={() => void run(async () => {
                  const api = canvas.current?.api();
                  if (api) await exportCanvas(api, activeName, format);
                })}>{label}</MainMenu.Item>)}
              <MainMenu.Item onSelect={() => void run(async () => { if (await flush()) await exportBackup(); })}>
                Workspace backup
              </MainMenu.Item>
            </MainMenu.Sub.Content>
          </MainMenu.Sub>}
          settingsMenu={<MainMenu.Item icon={<IconSettings size={16} />} onSelect={() => showSettings(true)}>Custom fonts…</MainMenu.Item>}
          openBoards={openBoardsPanel} />
      </Provider> : <div className="workspace-empty">
        {failure ? <><h2>Workspace unavailable</h2><p role="alert">{failure}</p>
          <button type="button" className="workspace-button" onClick={() => retryLoad((value) => value + 1)}>Try again</button></>
          : <p>Opening workspace…</p>}
      </div>}
    </div>
    <input ref={importInput} type="file" hidden multiple accept=".excalidraw,.excalidrawlib,.png,.svg,.zip" onChange={(event) => {
      const files = Array.from(event.target.files ?? []);
      event.target.value = "";
      if (!files.length) return;
      void run(async () => {
        if (!(await flush())) return;
        const imported: Drawing[] = [];
        let library = getLocalStorage<LibraryItems>(KeyForLibraryItems, []);
        let libraryChanged = false;
        let restored = false;
        for (const file of files) {
          try {
            const entries = /\.zip$/i.test(file.name) ? await importBackup(file) : [file];
            if (!entries) {
              restored = true;
              library = mergeLibraryItems(getLocalStorage<LibraryItems>(KeyForLibraryItems, []), library);
              continue;
            }
            for (const entry of entries) {
              try {
                if (/\.excalidrawlib$/i.test(entry.name)) {
                  library = mergeLibraryItems(library, await loadLibraryFromBlob(entry));
                  libraryChanged = true;
                } else {
                  const board = await importCanvasFile(entry);
                  await saveDrawing(board);
                  imported.push(board);
                }
              } catch (error) {
                toast.error(`${entry.name}: ${describeError(error)}`);
              }
            }
          } catch (error) {
            toast.error(`${file.name}: ${describeError(error)}`);
          }
        }
        if (libraryChanged || restored) setLocalStorage(KeyForLibraryItems, library);
        await refresh();
        if (imported.length) {
          await captureThumbnail();
          setTabs((old) => [...old, ...imported.map((board) => board.id)]);
          setActive(imported.at(-1));
        } else if (active && restored) {
          setActive(await getCanvas(active.id));
          setInstance((value) => value + 1);
        } else if (libraryChanged) {
          await canvas.current?.api()?.updateLibrary({ libraryItems: library });
        }
        if (imported.length) {
          toast.success(imported.length === 1 ? `Imported “${imported[0].name}”.` : `Imported ${imported.length} boards.`);
        }
        if (libraryChanged) toast.success("Excalidraw library imported.");
        if (restored) toast.success("Workspace imported. Reload to apply any restored fonts.");
      });
    }} />
    {settings && <Settings close={() => showSettings(false)} flush={flush} />}
    {confirm && <WorkspaceDialog title={confirm.title} close={() => setConfirm(undefined)}
      host={document.querySelector(".boards-sidebar")}>
      <div className="workspace-form">
        <p>{confirm.message}</p>
        <div className="workspace-dialog-actions">
          <button type="button" className="workspace-button" autoFocus onClick={() => setConfirm(undefined)}>Cancel</button>
          <button type="button" className="workspace-button workspace-danger" onClick={() => {
            const action = confirm.run;
            setConfirm(undefined);
            void run(action);
          }}>{confirm.action}</button>
        </div>
      </div>
    </WorkspaceDialog>}
  </main>;
}
