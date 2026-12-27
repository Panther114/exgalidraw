import "../../workspace-base.css";
import "@excalidraw/excalidraw/index.css";
import "./workspace.css";
import { useCallback, useEffect, useRef, useState } from "react";
import { Provider } from "jotai";
import { toast, Toaster } from "sonner";
import { clearFontSlot, getFontConfig, updateFontSlot, type FontConfig } from "excali-shared";
import { MainMenu, loadLibraryFromBlob, mergeLibraryItems } from "@excalidraw/excalidraw";
import type { LibraryItems } from "@excalidraw/excalidraw/types";
import {
  IconCopy, IconDatabase, IconLayoutGrid, IconPencil, IconPlus, IconTypography, IconUpload,
} from "@tabler/icons-react";
import { runBackup } from "./auto-backup";
import { BOARDS_SIDEBAR, CanvasEditor, type CanvasHandle } from "./canvas-editor";
import { BOARD_SORTS, BoardsPanel, createBoardEdits, InlineName, moveInOrder, type BoardSort, type BoardTarget } from "./boards-panel";
import { CODE_FONT_STACK } from "./code-block";
import { WorkspaceDialog } from "./dialog";
import { BoardErrorBoundary } from "./error-boundary";
import { ExportDialog } from "./export-dialog";
import { StorageDialog, storageStatus } from "./storage-dialog";
import { useWorkspaceTheme } from "./use-workspace-theme";
import {
  type Collection, type Drawing, type DrawingMetadata, createCollection, DB_BLOCKED, DB_OUTDATED,
  deleteDrawings, dissolveCollection, getCanvas, getCollections, getDrawings, organizeBoards, recoverStashes, renameDrawing, saveDrawing,
  setThumbnail, updateCollection, workspaceChanges,
} from "../editor/utils/indexdb";
import {
  canvasThumbnail, importBackup, importCanvasFile, inheritedState, newCanvas, sceneSnapshot, type SceneSnapshot,
} from "./workspace-files";
import { getLocalStorage, KeyForLibraryItems, setLocalStorage } from "../editor/utils/local";

const TABS_KEY = "exgalidraw-tabs-v1";
const DOCKED_KEY = "exgalidraw-boards-docked";
const SORT_KEY = "exgalidraw-boards-sort";
const UNSAVED = "The open board could not be saved, so the action was cancelled. Resolve the save problem and try again.";
const isMac = /Mac|iPhone|iPad/.test(navigator.platform);
/** A shortcut in the notation of the operating system. */
const keys = (shortcut: string) => isMac ? shortcut.replace("Ctrl+", "⌘").replace("Shift+", "⇧") : shortcut;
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

function RenameDialog({ name, rename, close }: { name: string; rename: (name: string) => void; close: () => void }) {
  return <WorkspaceDialog title="Rename board" close={close}>
    <div className="workspace-form">
      <InlineName className="workspace-text-input" label="Board name" value={name} commit={(value) => { rename(value); close(); }} cancel={close} />
    </div>
  </WorkspaceDialog>;
}

function Settings({ close, flush }: { close: () => void; flush: () => Promise<boolean> }) {
  const [fonts, setFonts] = useState<FontConfig>(EMPTY_FONTS);
  const [busy, setBusy] = useState(false);
  const [changed, setChanged] = useState(false);
  useEffect(() => { void getFontConfig().then((value) => setFonts(value ?? EMPTY_FONTS)); }, []);
  return <WorkspaceDialog title="Custom fonts" close={close}>
    <div className="workspace-form">
      <p>Upload a TTF, OTF, WOFF or WOFF2 font to replace the corresponding font on this device.
        A custom code font renders code blocks as high-resolution images instead of vector graphics.</p>
      {(Object.keys(FONT_SLOTS) as (keyof FontConfig)[]).map((slot) => <div className="font-row" key={slot}>
        <div><strong>{FONT_SLOTS[slot]}</strong><small>
          {fonts[slot]?.type === "custom" ? fonts[slot].family : "Built-in font"}
        </small></div>
        <label className="workspace-button workspace-file-button">Upload<span className="sr-only"> {FONT_SLOTS[slot]} font</span>
          <input type="file" accept=".ttf,.otf,.woff,.woff2" disabled={busy} onChange={async (event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            setBusy(true);
            try {
              if (!/\.(ttf|otf|woff2?)$/i.test(file.name) || file.size > 15 * 1024 * 1024) {
                throw new Error("Choose a TTF, OTF, WOFF or WOFF2 file under 15 MB.");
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
  const [storage, showStorage] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [exporting, setExporting] = useState<SceneSnapshot>();
  const [sort, setSort] = useState<BoardSort>(() => {
    const saved = localStorage.getItem(SORT_KEY);
    return saved && Object.hasOwn(BOARD_SORTS, saved) ? saved as BoardSort : "edited";
  });
  const changeSort = (value: BoardSort) => {
    setSort(value);
    try { localStorage.setItem(SORT_KEY, value); } catch { /* Preference only. */ }
  };
  const [picked, setPicked] = useState<ReadonlySet<string>>();
  const boardsScroll = useRef(0);
  const [blocked, setBlocked] = useState(false);
  const [search, setSearch] = useState("");
  const [collectionId, selectCollection] = useState("");
  const [confirm, setConfirm] = useState<Confirm>();
  const [failure, setFailure] = useState<string>();
  const [reload, retryLoad] = useState(0);
  const canvas = useRef<CanvasHandle>(null);
  const busy = useRef(false);
  const queue = useRef<Promise<void>>(Promise.resolve());
  // The board that is open now, for work that was queued while another one was open.
  const activeId = useRef<string>(undefined);
  const importInput = useRef<HTMLInputElement>(null);
  const { theme, preference, change: changeTheme } = useWorkspaceTheme();
  const [edits] = useState(createBoardEdits);
  useEffect(() => edits.prune(boards), [boards, edits]);

  const refresh = useCallback(async () => {
    const [drawings, groups] = await Promise.all([getDrawings(), getCollections()]);
    setBoards(drawings);
    setCollections(groups);
    return drawings;
  }, []);

  useEffect(() => {
    // Upgrading the database waits for windows of an older release to close.
    const onBlocked = () => setBlocked(true);
    const onOutdated = () => toast.warning("Exgalidraw was updated in another window.", {
      id: "outdated", duration: Infinity, action: { label: "Reload", onClick: () => location.reload() },
    });
    window.addEventListener(DB_BLOCKED, onBlocked);
    window.addEventListener(DB_OUTDATED, onOutdated);
    return () => {
      window.removeEventListener(DB_BLOCKED, onBlocked);
      window.removeEventListener(DB_OUTDATED, onOutdated);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const boot = async () => {
      if (await recoverStashes()) {
        toast.info("Unsaved changes from an earlier session were recovered as a separate board.", { duration: 15_000 });
      }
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
        activeId.current = drawing.id;
        setActive(drawing);
        setInstance((value) => value + 1);
        setTabs(existing.includes(drawing.id) ? existing : [...existing, drawing.id]);
        setFailure(undefined);
        setBlocked(false);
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
        if (busy.current || current.busy() || !current.api() || document.querySelector(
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
        // Opening the board again would blank it until its images are decoded.
        current.show(stored);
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
  const saveFirst = useCallback(async () => {
    if (!(await flush())) throw new Error(UNSAVED);
  }, [flush]);
  /** Runs workspace operations one after another. None is dropped while another is in progress. */
  const run = useCallback((work: () => Promise<void>) => {
    queue.current = queue.current.then(async () => {
      busy.current = true;
      try { await work(); }
      catch (error) { toast.error(describeError(error)); }
      finally { busy.current = false; }
    });
    return queue.current;
  }, []);

  /** Asks once for protection from automatic removal, after the first real edit. */
  const protectedStorage = useRef(false);
  const onSaved = useCallback((record: DrawingMetadata) => {
    edits.saved(record);
    if (protectedStorage.current) return;
    protectedStorage.current = true;
    void navigator.storage?.persisted?.().then((persisted) => persisted || navigator.storage.persist()).catch(() => {});
  }, [edits]);

  useEffect(() => {
    let warned = false;
    const check = async () => {
      if (document.hidden) return;
      const status = await storageStatus();
      if (status?.low && !warned) {
        warned = true;
        toast.warning("Browser storage is almost full. New edits may soon fail to save.", {
          duration: 15_000, action: { label: "Review", onClick: () => showStorage(true) },
        });
      }
      const result = await runBackup();
      if (result === "no permission") {
        toast.warning("The scheduled backup needs access to its folder.", {
          id: "backup-access", duration: Infinity,
          action: { label: "Allow", onClick: () => void run(async () => {
            if (await runBackup(true) === "saved") toast.success("Backup saved.");
          }) },
        });
      }
    };
    const start = () => void check().catch((error) => {
      toast.error(`The scheduled backup failed. ${describeError(error)}`, { id: "backup-failed", duration: 15_000 });
    });
    const first = setTimeout(start, 15_000);
    const timer = setInterval(start, 15 * 60_000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [run]);

  /** Stores a preview of the open board for the board list. Failures only cost the preview. */
  const captureThumbnail = useCallback(async () => {
    const api = canvas.current?.api();
    const id = active?.id;
    if (!api || !id) return;
    const scene = sceneSnapshot(api);
    try {
      // The preview is drawn after the next board is on screen.
      await new Promise((resolve) => "requestIdleCallback" in window ? requestIdleCallback(resolve, { timeout: 2000 }) : setTimeout(resolve, 200));
      const thumbnail = await canvasThumbnail(scene);
      if (thumbnail === undefined) return;
      await setThumbnail(id, thumbnail);
      setBoards((current) => current.map((board) => board.id === id ? { ...board, thumbnail } : board));
    } catch { /* The board list falls back to an initial. */ }
  }, [active?.id]);

  const switchTo = useCallback((board: Drawing) => {
    void captureThumbnail();
    activeId.current = board.id;
    setActive(board);
    setTabs((current) => current.includes(board.id) ? current : [...current, board.id]);
  }, [captureThumbnail]);

  const openBoard = useCallback((id: string) => void run(async () => {
    if (id === activeId.current) return;
    await saveFirst();
    const board = await getCanvas(id);
    if (!board) throw new Error("This board is no longer available.");
    switchTo(board);
  }), [run, saveFirst, switchTo]);

  const addBoard = () => {
    // A double-click on "New" means one board.
    if (busy.current) return;
    void run(async () => {
      await saveFirst();
      const drawing = newCanvas(uniqueName("Untitled canvas", boards));
      const api = canvas.current?.api();
      if (api) drawing.appState = inheritedState(api.getAppState());
      if (collectionId) drawing.collectionIds = [collectionId];
      await saveDrawing(drawing);
      await refresh();
      switchTo(drawing);
    });
  };

  const renameBoard = (id: string, name: string) => void run(async () => {
    await renameDrawing(id, name);
    await refresh();
  });

  const duplicateBoard = (id: string) => void run(async () => {
    await saveFirst();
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

  const removeBoards = (chosen: DrawingMetadata[]) => setConfirm({
    title: chosen.length === 1 ? "Delete board" : `Delete ${chosen.length} boards`,
    message: `${chosen.length === 1 ? `“${chosen[0].name}”` : `${chosen.length} boards`} will be permanently deleted from this browser. This cannot be undone. Export a workspace backup first to keep a copy.`,
    action: "Delete",
    run: async () => {
      const ids = new Set(chosen.map((board) => board.id));
      await deleteDrawings([...ids]);
      setPicked(undefined);
      const remaining = await refresh();
      setTabs((current) => current.filter((id) => !ids.has(id)));
      if (!activeId.current || !ids.has(activeId.current)) return;
      let next = remaining[0] ? await getCanvas(remaining[0].id) : undefined;
      if (!next) {
        next = newCanvas();
        await saveDrawing(next);
        await refresh();
      }
      const replacement = next;
      activeId.current = replacement.id;
      setActive(replacement);
      setTabs((current) => current.includes(replacement.id) ? current : [...current, replacement.id]);
    },
  });

  const organize = (ids: string[], change: Parameters<typeof organizeBoards>[1]) => void run(async () => {
    await organizeBoards(ids, change);
    await refresh();
  });

  /** Moves a board in the list. The order on screen becomes the manual order. */
  const moveBoard = (id: string, target: BoardTarget) => {
    const moved = moveInOrder(boards.map((board) => ({ ...board, ...edits.of(board) })), sort, id, target);
    const places = new Map(moved.map((board, order) => [board.id, { order, pinned: board.pinned }]));
    // Shown at once: a dropped row must not jump back while the order is written.
    setBoards((current) => current.map((board) => ({ ...board, ...places.get(board.id) })));
    changeSort("manual");
    organize([...places.keys()], (board) => places.get(board.id) ?? {});
  };

  const removeCollection = (collection: Collection) => setConfirm({
    title: "Delete collection",
    message: `The collection “${collection.name}” will be removed. Its boards are kept.`,
    action: "Delete collection",
    run: async () => {
      await dissolveCollection(collection.id);
      if (collectionId === collection.id) selectCollection("");
      await refresh();
    },
  });

  const startExport = () => {
    const api = canvas.current?.api();
    // An open inline editor holds text that the scene does not have yet.
    if (api) void run(async () => { await flush(); setExporting(sceneSnapshot(api)); });
  };
  const startRename = () => requestAnimationFrame(() => {
    const title = document.querySelector<HTMLButtonElement>(".board-title-button");
    // Small screens have no room for the title.
    if (title?.offsetParent) title.click();
    else setRenaming(true);
  });

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const command = event.ctrlKey || event.metaKey;
      const key = event.key.toLowerCase();
      const act = (action: () => void) => {
        event.preventDefault();
        event.stopPropagation();
        if (!event.repeat && !document.querySelector("dialog[open]")) action();
      };
      if (command && !event.altKey && !event.shiftKey && key === "s") {
        return act(() => void run(async () => {
          await saveFirst();
          toast.success("Saved in this browser.", { id: "saved", duration: 1500 });
        }));
      }
      if (command && !event.altKey && event.shiftKey && key === "e") return act(startExport);
      if (event.target instanceof Element && event.target.closest(".code-inline-editor, .code-find")) return;
      if (command && !event.altKey && !event.shiftKey && key === "o") return act(() => importInput.current?.click());
      if (!event.altKey || !command || tabs.length < 2) return;
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
      event.preventDefault();
      const offset = event.key === "ArrowRight" ? 1 : -1;
      openBoard(tabs[(tabs.indexOf(activeId.current ?? "") + offset + tabs.length) % tabs.length]);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  const importFiles = (files: File[]) => void run(async () => {
    await saveFirst();
    const imported: Drawing[] = [];
    let library = getLocalStorage<LibraryItems>(KeyForLibraryItems, []);
    let libraryChanged = false;
    let restored = false;
    for (const file of files) {
      try {
        let entries = [file];
        if (/\.zip$/i.test(file.name)) {
          const backup = await importBackup(file);
          if ("warnings" in backup) {
            restored = true;
            for (const warning of backup.warnings) toast.warning(warning);
            library = mergeLibraryItems(getLocalStorage<LibraryItems>(KeyForLibraryItems, []), library);
            continue;
          }
          entries = backup.entries;
        }
        for (const entry of entries) {
          try {
            if (/\.excalidrawlib$/i.test(entry.name)) {
              library = mergeLibraryItems(library, await loadLibraryFromBlob(entry));
              libraryChanged = true;
            } else {
              const board = await importCanvasFile(entry);
              if (collectionId) board.collectionIds = [collectionId];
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
    await refresh();
    const last = imported.at(-1);
    // The open canvas stores the library when it changes, and shows it at once.
    if (libraryChanged || restored) await canvas.current?.api()?.updateLibrary({ libraryItems: library, merge: false });
    if (last) {
      switchTo(last);
      setTabs((old) => [...new Set([...old, ...imported.map((board) => board.id)])]);
      toast.success(imported.length === 1 ? `Imported “${last.name}”.` : `Imported ${imported.length} boards.`);
    }
    if (libraryChanged) toast.success("Excalidraw library imported.");
    if (restored) toast.success("Workspace imported. Reload to apply any restored fonts.");
  });

  const recover = (copy: boolean, content?: ReturnType<CanvasHandle["snapshot"]>) => void run(async () => {
    if (!active) return;
    if (copy) {
      const duplicate = newCanvas(`${activeName} (recovered)`, content ?? canvas.current?.snapshot());
      await saveDrawing(duplicate);
      setTabs((current) => [...current, duplicate.id]);
      activeId.current = duplicate.id;
      setActive(duplicate);
    } else {
      const newer = await getCanvas(active.id);
      if (!newer) {
        // Deleted in another window, and the edits made here are not wanted.
        retryLoad((value) => value + 1);
        return;
      }
      setActive(newer);
      setInstance((value) => value + 1);
    }
    await refresh();
  });

  const openBoardsPanel = () => canvas.current?.api()?.toggleSidebar({ name: BOARDS_SIDEBAR, force: true });

  return <main className="exgalidraw-workspace">
    <div className="workspace-content">
      {active ? <BoardErrorBoundary key={`${active.id}:${instance}`} actions={<>
        <button type="button" className="workspace-button" onClick={() => setInstance((value) => value + 1)}>Try again</button>
        {boards.filter((board) => board.id !== active.id).slice(0, 1).map((board) =>
          <button type="button" key={board.id} className="workspace-button" onClick={() => openBoard(board.id)}>Open “{board.name}”</button>)}
        <button type="button" className="workspace-button workspace-primary" onClick={addBoard}>New board</button>
      </>}><Provider>
        <CanvasEditor drawing={active} title={activeName} theme={theme} themePreference={preference} changeTheme={changeTheme} codeFont={codeFont}
          handle={canvas} recover={recover} openFile={() => importInput.current?.click()} importFiles={importFiles} onSaved={onSaved}
          rename={(name) => renameBoard(active.id, name)} renameBoard={startRename} exportBoard={startExport} newBoard={addBoard}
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
          boardsPanel={<BoardsPanel boards={boards} edits={edits} collections={collections} activeId={active.id}
            search={search} setSearch={setSearch} collectionId={collectionId} selectCollection={selectCollection}
            refresh={() => void flush().then(refresh).catch((error) => toast.error(describeError(error)))}
            open={openBoard} create={addBoard} rename={renameBoard} duplicate={duplicateBoard} remove={removeBoards}
            sort={sort} setSort={changeSort} move={moveBoard}
            scroll={boardsScroll} picked={picked} setPicked={setPicked}
            setPinned={(ids, pinned) => organize(ids, () => ({ pinned }))}
            setMembership={(ids, id, enabled) => organize(ids, ({ collectionIds }) => ({
              collectionIds: enabled ? [...new Set([...collectionIds, id])] : collectionIds.filter((value) => value !== id),
            }))}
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
            <MainMenu.Item icon={<IconPencil size={16} />} onSelect={startRename}>Rename board</MainMenu.Item>
          </>}
          exportMenu={<MainMenu.Item icon={<IconUpload size={16} />} onSelect={startExport} shortcut={keys("Ctrl+Shift+E")}>Export…</MainMenu.Item>}
          settingsMenu={<>
            <MainMenu.Item icon={<IconDatabase size={16} />} onSelect={() => showStorage(true)}>Storage and backups…</MainMenu.Item>
            <MainMenu.Item icon={<IconTypography size={16} />} onSelect={() => showSettings(true)}>Custom fonts…</MainMenu.Item>
          </>}
          openBoards={openBoardsPanel} />
      </Provider></BoardErrorBoundary> : <div className="workspace-empty">
        {failure ? <><h2>Workspace unavailable</h2><p role="alert">{failure}</p>
          <button type="button" className="workspace-button" onClick={() => retryLoad((value) => value + 1)}>Try again</button></>
          : <p role="status">{blocked ? "Close all other Exgalidraw windows and tabs to finish the update." : "Opening workspace…"}</p>}
      </div>}
    </div>
    <input ref={importInput} type="file" hidden multiple accept=".excalidraw,.excalidrawlib,.png,.svg,.zip" onChange={(event) => {
      const files = Array.from(event.target.files ?? []);
      event.target.value = "";
      if (files.length) importFiles(files);
    }} />
    {exporting && <ExportDialog scene={exporting} name={activeName} dark={theme === "dark"} close={() => setExporting(undefined)} />}
    {storage && <StorageDialog boards={boards} flush={flush} close={() => showStorage(false)} />}
    {renaming && active && <RenameDialog name={activeName} rename={(name) => renameBoard(active.id, name)} close={() => setRenaming(false)} />}
    <Toaster theme={theme} position="bottom-center" offset={{ bottom: 76 }} mobileOffset={{ bottom: 120 }} />
    {settings && <Settings close={() => showSettings(false)} flush={flush} />}
    {confirm && <WorkspaceDialog title={confirm.title} close={() => setConfirm(undefined)}
      host={document.querySelector(".boards-sidebar")}>
      <div className="workspace-form">
        <p>{confirm.message}</p>
        <div className="workspace-dialog-actions">
          <button type="button" className="workspace-button" data-autofocus onClick={() => setConfirm(undefined)}>Cancel</button>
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
